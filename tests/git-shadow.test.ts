import { describe, expect, it } from "vitest";
import { buildMarkedShadow, locateUnchangedLineByGit } from "../src/tracking/gitShadow";

describe("private Git three-way line relocation", () => {
  it("builds a paired sentinel only in the shadow copy", () => {
    const marked = buildMarkedShadow("甲\n乙\n丙", 2, "a1");
    expect(marked.shadowText).toBe("甲\n⟦TS⟧SHADOW:a1:OPEN\n乙\n⟦TS⟧SHADOW:a1:CLOSE\n丙");
    expect(buildMarkedShadow("只有一行", 1, "x").shadowText).toContain("⟦TS⟧SHADOW:x:OPEN\n只有一行\n⟦TS⟧SHADOW:x:CLOSE");
  });

  it("relocates an unchanged target after arbitrary edits elsewhere", () => {
    const baseline = "第一段\n第二段\n他是目标行。\n第四段\n第五段";
    const current = "新增开场一\n新增开场二\n第一段\n第二段\n他是目标行。\n第四段已改\n第五段\n新增结尾";
    const moved = locateUnchangedLineByGit(baseline, current, 3, "target-1");
    expect(moved).toEqual({ status: "located", line: 5, originalLine: 3, text: "他是目标行。" });
    const withInsertBefore = "第一段\n第二段\n他是目标行。\n插入在后方\n第四段\n第五段";
    expect(locateUnchangedLineByGit(baseline, withInsertBefore, 3, "target-1")).toMatchObject({ status: "located", line: 3 });
  });

  it("does not claim a relocated line when the target itself was edited or deleted", () => {
    const baseline = "甲\n乙目标\n丙";
    expect(locateUnchangedLineByGit(baseline, "甲\n乙目标已改写\n丙", 2, "m").status).toBe("conflict");
    expect(locateUnchangedLineByGit(baseline, "甲\n丙", 2, "m").status).toBe("conflict");
    expect(locateUnchangedLineByGit(baseline, "甲\n乙目标\n丙", 99, "m").status).toBe("conflict");
  });
});
