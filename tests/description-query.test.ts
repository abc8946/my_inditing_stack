import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MapCharacterEvidenceProvider, evaluateWordConstraints, filterEntriesByDescription, parseDescription, strokeBandOf, structureName } from "../src/quickSuggestions/description";
import { decodeCompactRimePayload, RimeLexicon } from "../src/quickSuggestions/rimeLexicon";
import { queryQuickSuggestions } from "../src/quickSuggestions/query";

describe("deterministic description code parser", () => {
  it("parses arbitrary interleaving as independent ordered streams", () => {
    const grouped = parseDescription("mvaazx", 2);
    const interleaved = parseDescription("mazvax", 2);
    expect(grouped.ok).toBe(true); expect(interleaved.ok).toBe(true);
    if (!grouped.ok || !interleaved.ok) return;
    const expected = [{ tone: 4, structure: "a", strokeBand: "z" }, { tone: 1, structure: "a", strokeBand: "x" }];
    expect(grouped.constraints).toEqual(expected);
    expect(interleaved.constraints).toEqual(expected);
  });
  it("supports base structures, original j/k/g spellings and p mnemonic macros ap/fp/sp", () => {
    for (const [code, canonical] of [["a", "a"], ["s", "s"], ["d", "d"], ["f", "f"], ["g", "g"], ["h", "h"], ["j", "j"], ["k", "k"], ["ap", "j"], ["fp", "g"], ["sp", "k"]] as const) {
      const parsed = parseDescription(code, 1);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.constraints[0]?.structure).toBe(canonical);
    }
    expect(structureName("j")).toBe("左中右"); expect(structureName("g")).toBe("全包围"); expect(structureName("k")).toBe("上中下");
    const both = parseDescription("apap", 2);
    expect(both.ok && both.constraints.map((c) => c.structure)).toEqual(["j", "j"]);
    expect(parseDescription("apap", 1)).toMatchObject({ ok: false, code: "exceeds-length" });
  });
  it("binds '-' only to the immediately following value as that channel's skip prefix", () => {
    const tone = parseDescription("-v", 2); expect(tone.ok && tone.constraints).toEqual([{}, { tone: 1 }]);
    const structure = parseDescription("-ap", 2); expect(structure.ok && structure.constraints).toEqual([{}, { structure: "j" }]);
    const stroke = parseDescription("--c", 3); expect(stroke.ok && stroke.constraints).toEqual([{}, {}, { strokeBand: "c" }]);
    const mixed = parseDescription("m-av", 2); expect(mixed.ok && mixed.constraints).toEqual([{ tone: 4 }, { tone: 1, structure: "a" }]);
    const trailingWildcard = parseDescription("a-", 2);
    expect(trailingWildcard).toMatchObject({ ok: false, code: "dangling-skip" });
  });
  it("rejects malformed codes explicitly and never silently consumes beyond the character count", () => {
    expect(parseDescription("", 1)).toEqual({ ok: true, constraints: [{}], tokens: [] });
    for (const [code, expected] of [["-", "dangling-skip"], ["--", "dangling-skip"], ["6", "unknown-symbol"], ["0", "unknown-symbol"], ["1", "unknown-symbol"], ["5", "unknown-symbol"], ["Z", "unknown-symbol"], ["p", "unknown-symbol"], ["gp", "invalid-macro"], ["dp", "invalid-macro"], ["hp", "invalid-macro"], ["aa", "exceeds-length"], ["----a", "exceeds-length"]] as const) {
      expect(parseDescription(code, 1), code).toMatchObject({ ok: false, code: expected });
    }
  });
  it("maps subordinate stroke counts to confirmed z/x/c bands", () => {
    expect([1, 4, 5].map(strokeBandOf)).toEqual(["z", "z", "z"]);
    expect([6, 7, 9].map(strokeBandOf)).toEqual(["x", "x", "x"]);
    expect([10, 11, 48].map(strokeBandOf)).toEqual(["c", "c", "c"]);
    expect(strokeBandOf(0)).toBeUndefined(); expect(strokeBandOf(-1)).toBeUndefined();
  });
});

describe("injectable character evidence filtering", () => {
  const provider = new MapCharacterEvidenceProvider({
    妊: { structures: ["a"], tones: [4], subordinateStrokes: 4 },
    娠: { structures: ["a"], tones: [1], subordinateStrokes: 7 },
  });
  const entry = { text: "妊娠", tones: [4, 1] };
  it("evaluates tones, structures and subordinate bands per character position", () => {
    const parsed = parseDescription("mvaazx", 2);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(evaluateWordConstraints(entry, parsed.constraints, provider)).toEqual({ matched: true, unknown: [], mismatch: [] });
    const bad = evaluateWordConstraints(entry, parseDescription("mvaaxz", 2).ok ? (parseDescription("mvaaxz", 2) as { constraints: ReturnType<typeof parseDescription> extends infer _ ? any : never }).constraints : [], provider);
    expect(bad.mismatch).toEqual(["strokeBand", "strokeBand"]);
  });
  it("marks absent evidence unknown and never reports it as a match", () => {
    const parsed = parseDescription("mvaazx", 2); if (!parsed.ok) return;
    const absent = evaluateWordConstraints(entry, parsed.constraints, new MapCharacterEvidenceProvider({}));
    expect(absent.matched).toBe(false);
    expect(absent.unknown).toEqual(["structure", "strokeBand", "structure", "strokeBand"]);
    expect(filterEntriesByDescription([entry], parsed.constraints, undefined).matched).toEqual([]);
  });
  it("allows any evidence tone reading for a polyphonic character", () => {
    const poly = new MapCharacterEvidenceProvider({ 长: { tones: [2, 3], structures: ["d"] } });
    expect(evaluateWordConstraints({ text: "长" }, parseDescription("bd", 1).ok ? (parseDescription("bd", 1) as any).constraints : [], poly).matched).toBe(true);
    expect(evaluateWordConstraints({ text: "长" }, parseDescription("nd", 1).ok ? (parseDescription("nd", 1) as any).constraints : [], poly).matched).toBe(true);
    expect(evaluateWordConstraints({ text: "长" }, parseDescription("md", 1).ok ? (parseDescription("md", 1) as any).constraints : [], poly).mismatch).toEqual(["tone"]);
  });
});

describe("description constraints integrated with captured-first Rime query", () => {
  const payload = JSON.parse(gunzipSync(readFileSync(resolve("resources/rime-pinyin-simp.index.json.gz"))).toString("utf8"));
  const lexicon = new RimeLexicon(decodeCompactRimePayload(payload));
  const provider = new MapCharacterEvidenceProvider({
    妊: { structures: ["a"], subordinateStrokes: 4 }, 娠: { structures: ["a"], subordinateStrokes: 7 },
    人: { structures: ["d"] }, 参: { structures: ["s"] },
  });
  it("filters strict lexicon candidates by parsed tone+structure+band constraints", () => {
    const parsed = parseDescription("mvaazx", 2); if (!parsed.ok) return;
    const list = queryQuickSuggestions("renshen", [], lexicon, { constraints: parsed.constraints, evidence: provider, limit: 100 });
    expect(list.map((c) => c.target)).toContain("妊娠");
    expect(list.every((c) => c.kind === "lexicon" && c.target === "妊娠")).toBe(true);
    expect(list).toHaveLength(1);
  });
  it("keeps captured user bubbles even when experimental evidence would filter lexicon entries", () => {
    const parsed = parseDescription("mvaazx", 2); if (!parsed.ok) return;
    const captured = { id: "u", target: "妊娠", triggers: ["renshen"], origin: "manual" as const, count: 0, enabled: true, row: 0 as const, x: 0, createdAt: 1, updatedAt: 1 };
    const list = queryQuickSuggestions("renshen", [captured], lexicon, { constraints: parsed.constraints, evidence: new MapCharacterEvidenceProvider({}), limit: 100 });
    expect(list).toEqual([expect.objectContaining({ kind: "captured", target: "妊娠" })]);
  });
});
