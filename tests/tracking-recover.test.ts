import { describe, expect, it } from "vitest";
import { captureShortShadow } from "../src/tracking/model";
import { recoverByShortShadow, type RecoveryAnchor } from "../src/tracking/recover";

function anchor(baseline: string, indexValue = "100"): RecoveryAnchor {
  return { kind: "track", baselineText: baseline, baselineLine: 2, shadow: captureShortShadow(baseline, 1, indexValue), indexValue };
}

describe("short-shadow content recovery candidates", () => {
  const baseline = "前一行的上下文\n他花了100块钱\n后一行的上下文";
  it("keeps an untouched or append-only target at state 1", () => {
    const a = anchor(baseline);
    const exact = recoverByShortShadow(a, baseline);
    expect(exact).toHaveLength(1);
    expect(exact[0]).toMatchObject({ line: 2, evidence: "exact", contextMatched: 2 });
    expect(exact[0]!.score).toMatchObject({ final: 100, state: 1 });
    const appended = recoverByShortShadow(a, "前一行的上下文\n他花了100块钱，然后又走了很远\n后一行的上下文");
    expect(appended[0]).toMatchObject({ line: 2, evidence: "append", contextMatched: 2 });
    expect(appended[0]!.score).toMatchObject({ state: 1, final: 100 });
  });

  it("recognizes a rewritten target when the old index survives with full surrounding context", () => {
    const recovered = recoverByShortShadow(anchor(baseline), "前一行的上下文\n他花了足足有100块\n后一行的上下文");
    expect(recovered[0]).toMatchObject({ line: 2, evidence: "rewrite-index-preserved", contextMatched: 2 });
    expect(recovered[0]!.score).toMatchObject({ state: 2, final: 85 });
    expect(recovered[0]!.column).toBeUndefined();
  });

  it("never auto-binds an index holder with lost context; full context loss is state 4", () => {
    const distant = recoverByShortShadow(anchor(baseline), "陌生开头\n余额还剩100元\n陌生结尾");
    expect(distant[0]).toMatchObject({ line: 2, evidence: "external-index-holder", contextMatched: 0 });
    expect(distant[0]!.score).toMatchObject({ state: 3, final: 20 });
    const exactLost = recoverByShortShadow(anchor(baseline), "完全无关\n他花了100块钱\n完全无关结尾");
    expect(exactLost[0]!.score).toMatchObject({ state: 4, hardLost: true });
  });

  it("moved blocks with intact short context are found globally, even after arbitrary prepends", () => {
    const moved = "很长的新开头\n更多新开头\n前一行的上下文\n他花了足足有100块\n后一行的上下文\n别的结尾";
    const recovered = recoverByShortShadow(anchor(baseline), moved);
    expect(recovered[0]).toMatchObject({ line: 4, evidence: "rewrite-index-preserved", contextMatched: 2 });
    expect(recovered[0]!.score.state).toBe(2);
  });

  it("marks equal strong candidates ambiguous instead of selecting the first", () => {
    const copied = `${baseline}\n分隔\n${baseline}`;
    const recovered = recoverByShortShadow(anchor(baseline), copied);
    expect(recovered).toHaveLength(2);
    expect(recovered.every((c) => c.score.state === 3 && c.score.final <= 54)).toBe(true);
  });

  it("detects baseline duplicate target lines and repeated indexes as non-automatic", () => {
    const duplicateBase = "路人甲\n他花了100块钱\n路人乙\n他花了100块钱\n路人丙";
    const recovered = recoverByShortShadow(anchor(duplicateBase), "路人甲\n他花了100块钱\n路人乙\n他花了100块钱\n路人丙");
    expect(recovered.length).toBeGreaterThanOrEqual(2);
    expect(recovered.every((c) => c.score.state !== 1)).toBe(true);
  });
});
