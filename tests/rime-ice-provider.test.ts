import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseBuiltinLexiconPack } from "../src/lexiconPlugins/manifest";
import { LexiconPluginRegistry } from "../src/lexiconPlugins/registry";
import { parseRimeIceTable, readTarGz, RimeIceLexiconProvider, verifyPluginArchive } from "../src/extension/rimeIceProvider";
import * as fs from "node:fs";

const dir = path.resolve("resources/lexicon-packs/rime-ice");
const manifest = parseBuiltinLexiconPack(JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8")))!;
const archive = path.join(dir, manifest.archive);

describe("bundled rime-ice archive lazy adapter", () => {
  it("verifies the pinned untouched archive and rejects wrong size or hash", () => {
    const bytes = verifyPluginArchive(archive, manifest);
    expect(bytes.length).toBe(16786446);
    expect(() => verifyPluginArchive(archive, { ...manifest, archiveBytes: manifest.archiveBytes + 1 })).toThrow(/size mismatch/);
    expect(() => verifyPluginArchive(archive, { ...manifest, archiveSha256: "0".repeat(64) })).toThrow(/SHA256/);
  });
  it("parses only plain tab-separated dictionary rows and skips comments/metadata/malformed rows", () => {
    const parsed = parseRimeIceTable("---\nname: test\n...\n妊娠\tren shen\t99\n# ignored\nbroken line\n人参\tren shen\t100\tcomment\n");
    expect(parsed.entries).toEqual([{ text: "妊娠", code: "renshen", syllables: ["ren", "shen"], weight: 99 }, { text: "人参", code: "renshen", syllables: ["ren", "shen"], weight: 100 }]);
    expect(parsed.skipped).toBe(1);
  });
  it("reads a selected real upstream table from tar.gz without extracting other files to disk and indexes only when enabled", async () => {
    const provider = new RimeIceLexiconProvider(manifest, archive, ["cn_dicts/others.dict.yaml"]);
    expect(provider.status()).toEqual({ state: "not-loaded", error: null, tables: [] });
    let prefs = {};
    const registry = new LexiconPluginRegistry(() => prefs);
    registry.register(provider);
    expect(await registry.query({ rawLatin: "epanggong" })).toEqual([]);
    expect(provider.status().state).toBe("not-loaded");
    prefs = { "rime-ice": { enabled: true } };
    const found = await registry.query({ rawLatin: "e pang gong", limit: 10 });
    expect(found.map((x) => x.text)).toContain("阿房宫");
    expect(found.every((x) => x.source === "rime-ice")).toBe(true);
    expect(provider.status().state).toBe("ready");
    expect(provider.status().tables).toEqual(["cn_dicts/others.dict.yaml"]);
    registry.unregister("rime-ice");
    expect(provider.status().state).toBe("disabled");
  }, 30000);
  it("reads a member by path from the gzip archive", () => {
    const files = readTarGz(fs.readFileSync(archive), (p) => p === "cn_dicts/others.dict.yaml" || p === "pack.json");
    expect(files.has("cn_dicts/others.dict.yaml")).toBe(true);
    expect(files.has("pack.json")).toBe(false);
    expect(files.get("cn_dicts/others.dict.yaml")!.data.toString("utf8")).toContain("阿房宫");
  }, 30000);
  it("indexes imported plain-text tables from the untouched archive on demand", async () => {
    const provider = new RimeIceLexiconProvider(manifest, archive);
    const started = Date.now();
    const rows = await provider.query({ rawLatin: "renshen", limit: 300 });
    const elapsed = Date.now() - started;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.source === "rime-ice" && typeof row.weight === "number")).toBe(true);
    expect(provider.status().tables).toEqual(["cn_dicts/8105.dict.yaml", "cn_dicts/base.dict.yaml", "cn_dicts/ext.dict.yaml", "cn_dicts/tencent.dict.yaml", "cn_dicts/others.dict.yaml"]);
    expect(elapsed).toBeLessThan(30000);
    provider.dispose();
  }, 60000);
});
