import { describe, expect, it } from "vitest";
import { parseDescription, evaluateWordConstraints } from "../src/quickSuggestions/description";
import { characterFeaturesFromSources, deriveStrokeStructure, parseIds, type CharacterSourceResolver } from "../src/quickSuggestions/strokeStructure";

const ids: Record<string, string | string[]> = {
  妊: "⿰女壬", 娠: "⿰女辰", 好: "⿰女子", 国: "⿴囗玉", 固: "⿴囗古", 街: "⿲彳圭亍", 森: "⿱木⿰木木", 湖: "⿲氵古月", 庆: "⿸广大", 裹: "⿳亠果衣", 山: "山", 未知: "⿰女某", 歧: ["⿰止支", "⿰止攴"],
};
const counts: Record<string, number> = { 女: 3, 壬: 4, 辰: 7, 子: 3, 囗: 3, 玉: 5, 古: 5, 彳: 3, 圭: 6, 亍: 3, 木: 4, 氵: 3, 月: 4, 广: 3, 大: 3, 亠: 2, 果: 8, 衣: 6, 山: 3, 支: 4, 攴: 5 };
const resolver: CharacterSourceResolver = { ids: (ch) => ids[ch], totalStrokes: (ch) => counts[ch] };

describe("open-data IDS structure and subordinate strokes", () => {
  it("parses prefix trees and rejects malformed data", () => {
    expect(parseIds("⿰女壬")).toMatchObject({ kind: "op", operator: "⿰" });
    expect(parseIds("⿲氵古月")).toMatchObject({ kind: "op", parts: [{ char: "氵" }, { char: "古" }, { char: "月" }] });
    expect(parseIds("⿰女")).toBeUndefined();
    expect(parseIds("女余字")).toBeUndefined();
    expect(parseIds("")).toBeUndefined();
  });
  it("uses the right component strokes for left-right, matching existing 妊/娠 fixtures", () => {
    expect(deriveStrokeStructure("妊", resolver)).toMatchObject({ structures: ["a"], subordinateStrokes: 4, strokeBand: "z", unknown: [] });
    expect(deriveStrokeStructure("娠", resolver)).toMatchObject({ structures: ["a"], subordinateStrokes: 7, strokeBand: "x", unknown: [] });
    expect(deriveStrokeStructure("好", resolver)).toMatchObject({ structures: ["a"], subordinateStrokes: 3, strokeBand: "z" });
  });
  it("derives top-bottom, surrounds, triple structures and 品字, summing subordinate components only", () => {
    expect(deriveStrokeStructure("庆", resolver)).toMatchObject({ structures: ["f"], subordinateStrokes: 3, strokeBand: "z" });
    expect(deriveStrokeStructure("国", resolver)).toMatchObject({ structures: ["g"], subordinateStrokes: 5, strokeBand: "z" });
    expect(deriveStrokeStructure("街", resolver)).toMatchObject({ structures: ["j"], subordinateStrokes: 9, strokeBand: "x" });
    expect(deriveStrokeStructure("湖", resolver)).toMatchObject({ structures: ["j"], subordinateStrokes: 9, strokeBand: "x" });
    expect(deriveStrokeStructure("裹", resolver)).toMatchObject({ structures: ["k"], subordinateStrokes: 14, strokeBand: "c" });
    expect(deriveStrokeStructure("森", resolver)).toMatchObject({ structures: ["h"], subordinateStrokes: 8, strokeBand: "x" });
  });
  it("leaves single-component and missing evidence unknown instead of substituting total strokes", () => {
    expect(deriveStrokeStructure("山", resolver)).toMatchObject({ structures: ["d"], unknown: ["strokeBand"] });
    expect(deriveStrokeStructure("未知", resolver)).toMatchObject({ structures: ["a"], unknown: ["strokeBand"] });
    expect(characterFeaturesFromSources("山", resolver)).toEqual({ structures: ["d"] });
    expect(characterFeaturesFromSources("不存在", resolver)).toBeUndefined();
  });
  it("keeps multiple IDS decompositions and suppresses subordinate evidence when counts conflict", () => {
    const evidence = deriveStrokeStructure("歧", resolver);
    expect(evidence.ambiguous).toBe(true);
    expect(evidence.structures).toEqual(["a"]);
    expect(evidence.subordinateStrokes).toBeUndefined();
    expect(evidence.unknown).toContain("strokeBand");
    const provider = { features: (ch: string) => characterFeaturesFromSources(ch, resolver) };
    const parsed = parseDescription("---z", 4);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(evaluateWordConstraints({ text: "某山某歧", tones: [1, 1, 1, 1] }, parsed.constraints, provider)).toMatchObject({ matched: false, mismatch: [], unknown: ["strokeBand"] });
  });
});
