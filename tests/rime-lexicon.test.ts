import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RimeLexicon, parseRimeDictionary } from "../src/quickSuggestions/rimeLexicon";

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
