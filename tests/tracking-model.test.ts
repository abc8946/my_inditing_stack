import { describe, expect, it } from "vitest";
import {
  captureShortShadow,
  correctionLabel,
  splitGraphemes,
  scoreCandidate,
  type CandidateEvidence,
} from "../src/tracking/model";

const full = (target: CandidateEvidence["target"]): CandidateEvidence => ({ contextSaved: 8, contextMatched: 8, target });

describe("tracking four-state scoring", () => {
  it("only unique complete/append-only evidence can reach state 1", () => {
    expect(scoreCandidate(full("exact"))).toMatchObject({ final: 100, state: 1, duplicateLevel: "D0" });
    expect(scoreCandidate({ ...full("exact"), contextMatched: 7 })).toMatchObject({ final: 95, state: 1 });
    expect(scoreCandidate(full("append"))).toMatchObject({ final: 100, state: 1 });
    expect(scoreCandidate({ ...full("exact"), contextMatched: 4 })).toMatchObject({ final: 80, state: 2 });
  });

  it("drift, non-append rewrites, gaps and index holders are state 2 at most", () => {
    expect(scoreCandidate({ ...full("exact"), drift: 5 })).toMatchObject({ final: 85, state: 2, driftPenalty: 15 });
    expect(scoreCandidate(full("rewrite-index-preserved"))).toMatchObject({ final: 85, state: 2 });
    expect(scoreCandidate({ ...full("rewrite-index-preserved"), contextMatched: 3 })).toMatchObject({ final: 60, state: 2 });
    expect(scoreCandidate(full("none"))).toMatchObject({ final: 60, state: 2 });
    expect(scoreCandidate(full("external-index-holder"))).toMatchObject({ final: 80, state: 2 });
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 3, target: "none" })).toMatchObject({ final: 35, state: 3 });
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 4, target: "none" })).toMatchObject({ final: 40, state: 3 });
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target: "external-index-holder" })).toMatchObject({ final: 20, state: 3 });
  });

  it("weak location-only clues are state 3 and missing context hard-loses target candidates", () => {
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target: "none", coarseLocationHint: "bookmark" })).toMatchObject({ final: 25, state: 3 });
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target: "none", coarseLocationHint: "large-block" })).toMatchObject({ final: 30, state: 3 });
    for (const target of ["exact", "append", "rewrite-index-preserved", "partial-index"] as const) {
      expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target })).toMatchObject({ state: 4, hardLost: true });
      expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target }).final).toBeLessThan(20);
    }
    expect(scoreCandidate({ contextSaved: 8, contextMatched: 0, target: "none" })).toMatchObject({ state: 4, final: 0 });
    expect(scoreCandidate({ contextSaved: 0, contextMatched: 0, target: "exact" })).toMatchObject({ state: 1, final: 100 });
  });

  it("target/index duplication and ambiguity lower and cap confidence", () => {
    expect(scoreCandidate({ ...full("exact"), rT: 2 })).toMatchObject({ final: 85, state: 2, duplicateLevel: "D1T", duplicateCap: 89 });
    expect(scoreCandidate({ ...full("exact"), rI: 2 })).toMatchObject({ final: 89, state: 2, duplicateLevel: "D1I" });
    expect(scoreCandidate({ ...full("exact"), rT: 2, rI: 2 })).toMatchObject({ state: 3, duplicateLevel: "D2", duplicateCap: 54 });
    expect(scoreCandidate({ ...full("exact"), ambiguous: true })).toMatchObject({ state: 3, duplicateLevel: "D3" });
    expect(scoreCandidate({ ...full("rewrite-index-preserved"), rT: 2 })).toMatchObject({ state: 2, final: 70, duplicateLevel: "D1T" });
    expect(scoreCandidate({ ...full("append"), rI: 2, contextSaved: 8, contextMatched: 3 }).state).toBe(2);
  });
});

describe("short shadow and correction labels", () => {
  it("captures only existing neighboring lines, never bottom blank padding", () => {
    const shadow = captureShortShadow("一\n二\n三\n四\n五\n六\n七", 5, "六");
    expect(shadow.before.map((line) => line.text)).toEqual(["二", "三", "四", "五"]);
    expect(shadow.after.map((line) => line.text)).toEqual(["七"]);
    expect(shadow.target.text).toBe("六");
    expect(shadow.contextCount).toBe(5);
    expect(shadow.rT).toBe(1);
    expect(shadow.rI).toBe(1);
    const middle = captureShortShadow("A\nB\nC\nD\nE\nF\nG\nH\nI\nJ\nK", 5, "F");
    expect(middle.before.map((line) => line.text)).toEqual(["B", "C", "D", "E"]);
    expect(middle.after.map((line) => line.text)).toEqual(["G", "H", "I", "J"]);
    expect(middle.contextCount).toBe(8);
  });

  it("counts baseline duplicate target lines and repeated indexes", () => {
    const shadow = captureShortShadow("100\n他花了100又赚了100\n100", 1, "100");
    expect(shadow.rT).toBe(1);
    expect(shadow.rI).toBe(4);
  });

  it("does not treat a terminating EOL as a phantom empty context line", () => {
    const committed = captureShortShadow("甲100\r\n", 0, "100");
    expect(committed.after).toEqual([]);
    expect(committed.contextCount).toBe(0);
    const withBlank = captureShortShadow("甲100\r\n\r\n", 0, "100");
    expect(withBlank.after.map((line) => line.text)).toEqual([""]);
    expect(withBlank.contextCount).toBe(1);
  });

  it("uses custom names verbatim and dynamic line number/prefix up to 50 graphemes", () => {
    expect(correctionLabel(128, "他花了一百元", { customName: "核对金额" })).toBe("核对金额");
    expect(correctionLabel(128, "他花了一百元")).toBe("第128行 · 他花了一百元");
    const fifty = "😀".repeat(50);
    expect(correctionLabel(8, fifty)).toBe(`第8行 · ${fifty}`);
    expect(correctionLabel(8, "😀".repeat(51))).toBe(`第8行 · ${"😀".repeat(50)}…`);
    expect(splitGraphemes("e\u0301😀")).toHaveLength(2);
    expect(correctionLabel(8, fifty, { occurrence: 2, occurrenceCount: 2 })).toBe(`第8行 · ${fifty} · 2`);
  });
});
