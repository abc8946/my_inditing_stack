import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { RimeLexicon, decodeCompactRimePayload, parseRimeDictionary } from "../src/quickSuggestions/rimeLexicon";
import { queryQuickSuggestions } from "../src/quickSuggestions/query";
import type { QuickSuggestion } from "../src/quickSuggestions/store";

const raw = readFileSync(resolve("third_party/rime-pinyin-simp/pinyin_simp.dict.yaml"), "utf8");
const parsed = parseRimeDictionary(raw);
const lexicon = new RimeLexicon(parsed.entries);

describe("experimental Rime pinyin_simp lexicon adapter", () => {
  it("parses the pinned Apache-2.0 dictionary into normalized word entries", () => {
    expect(parsed.rows).toBe(65125);
    expect(parsed.entries.length).toBeGreaterThan(60000);
    expect(parsed.entries.filter((entry) => Array.from(entry.text).length > 1).length).toBeGreaterThan(45000);
    expect(parsed.skipped).toBeGreaterThanOrEqual(0);
  });
  it("performs strict Latin key lookup and returns intuitive words with toned readings", () => {
    for (const [rawLatin, target, tones] of [["renshen", "妊娠", [4, 1]], ["cuican", "璀璨", [3, 4]], ["gala", "旮旯", [1, 2]], ["cun", "村", [1]]] as const) {
      const entry = lexicon.lookup(rawLatin, 500).find((candidate) => candidate.text === target);
      expect(entry, `${rawLatin} → ${target}`).toBeTruthy();
      expect(entry?.tones).toEqual(tones);
    }
    expect(lexicon.lookup("renshen").some((entry) => entry.text === "妊娠")).toBe(true);
    expect(lexicon.lookup("ren shen").some((entry) => entry.text === "妊娠")).toBe(true);
    expect(lexicon.lookup("renshen").every((entry) => entry.key === "renshen")).toBe(true);
    expect(lexicon.lookup("renshenx").some((entry) => entry.text === "妊娠")).toBe(false);
  });
  it("filters optional exact tone patterns and treats unknown slots as wildcard", () => {
    const candidates = lexicon.lookup("renshen", 500);
    expect(candidates.filter((entry) => lexicon.matchesTonePattern(entry, [4, 1])).some((entry) => entry.text === "妊娠")).toBe(true);
    expect(lexicon.matchesTonePattern({ text: "妊娠", syllables: ["ren", "shen"], tones: [4, 1], key: "renshen", weight: 1 }, [undefined, 1])).toBe(true);
    expect(lexicon.matchesTonePattern({ text: "妊娠", syllables: ["ren", "shen"], tones: [4, 1], key: "renshen", weight: 1 }, [2, 1])).toBe(false);
  });
});

describe("built runtime Rime index and quick suggestion query", () => {
  const payload = JSON.parse(gunzipSync(readFileSync(resolve("resources/rime-pinyin-simp.index.json.gz"))).toString("utf8"));
  const runtimeLexicon = new RimeLexicon(decodeCompactRimePayload(payload));
  const captured = (target: string, overrides: Partial<QuickSuggestion> = {}): QuickSuggestion => ({ id: target, target, triggers: ["renshen"], origin: "manual", count: 0, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1, ...overrides });

  it("decodes the deterministic gzip artifact and keeps strict lookups", () => {
    expect(runtimeLexicon.size).toBe(65125);
    expect(runtimeLexicon.lookup("renshen", 500).find((entry) => entry.text === "妊娠")).toMatchObject({ tones: [4, 1] });
    expect(runtimeLexicon.lookup("cuican", 500).find((entry) => entry.text === "璀璨")).toMatchObject({ tones: [3, 4] });
  });
  it("orders enabled captured bubbles before lexicon, honors row/x, de-duplicates target and excludes disabled", () => {
    const list = queryQuickSuggestions("ren shen", [
      captured("妊娠"),
      captured("认神", { row: 1 }),
      captured("禁用词", { row: 0, enabled: false }),
    ], runtimeLexicon, { limit: 10 });
    expect(list[0]).toMatchObject({ kind: "captured", target: "妊娠" });
    expect(list[1]).toMatchObject({ kind: "captured", target: "认神" });
    expect(list.filter((candidate) => candidate.target === "妊娠")).toHaveLength(1);
    expect(list.some((candidate) => candidate.target === "禁用词")).toBe(false);
    expect(list.slice(2).every((candidate) => candidate.kind === "lexicon")).toBe(true);
    expect(list.slice(2).some((candidate) => candidate.target === "人参")).toBe(true);
  });
  it("applies optional tones to lexicon candidates while keeping captured user entries", () => {
    const list = queryQuickSuggestions("renshen", [captured("妊娠")], runtimeLexicon, { tones: [4, 1], limit: 100 });
    expect(list[0]).toMatchObject({ kind: "captured", target: "妊娠" });
    for (const candidate of list.slice(1)) {
      if (candidate.kind === "lexicon") expect(candidate.entry.tones).toEqual([4, 1]);
    }
    expect(queryQuickSuggestions("", [], runtimeLexicon)).toEqual([]);
  });
});
