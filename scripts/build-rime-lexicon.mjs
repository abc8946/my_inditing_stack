import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { parseRimeDictionary } from "../src/quickSuggestions/rimeLexicon.ts";

const root = resolve(import.meta.dirname, "..");
const rawPath = resolve(root, "third_party/rime-pinyin-simp/pinyin_simp.dict.yaml");
const output = resolve(root, "resources/rime-pinyin-simp.index.json.gz");
const raw = readFileSync(rawPath);
const parsed = parseRimeDictionary(raw.toString("utf8"));
const payload = {
  version: 1,
  source: {
    repository: "https://github.com/rime/rime-pinyin-simp",
    license: "Apache-2.0",
    rawSha256: createHash("sha256").update(raw).digest("hex"),
    upstreamCommit: readFileSync(resolve(root, "third_party/rime-pinyin-simp/UPSTREAM_COMMIT.txt"), "utf8").trim(),
  },
  fields: ["text", "syllables", "weight", "tones"],
  entries: parsed.entries.map((entry) => [entry.text, entry.syllables.join(" "), entry.weight, entry.tones.join("")]),
};
mkdirSync(dirname(output), { recursive: true });
const gzip = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 9, mtime: 0 });
writeFileSync(output, gzip);
console.log(JSON.stringify({ output, rawRows: parsed.rows, entries: parsed.entries.length, skipped: parsed.skipped, duplicates: parsed.duplicates, bytes: gzip.length }));
