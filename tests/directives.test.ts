import { describe, expect, it } from "vitest";
import { StateRuntime, expandDirectives, DEFAULT_TRACKING_PLACEHOLDER } from "../src/kernel";

describe("out-stack directives R/C", () => {
  it("R@100@ outputs 100 and captures only following same-frame occurrences until a newer same-value R", () => {
    const result = expandDirectives("甲￥R@100@，乙100，丙￥R@100@，丁100，戊100。");
    expect(result.text).toBe("甲100，乙100，丙100，丁100，戊100。");
    const tracks = result.directives.filter((item) => item.kind === "track");
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({ value: "100", start: 1 });
    expect(tracks[0]!.members.map((m) => [m.text, m.origin])).toEqual([["100", true], ["100", false]]);
    expect(tracks[1]!.members.map((m) => m.origin)).toEqual([true, false, false]);
    for (const track of tracks) {
      for (const member of track.members) expect(result.text.slice(member.start, member.end)).toBe("100");
    }
  });

  it("different index values do not override each other; R without argument uses the default placeholder", () => {
    const result = expandDirectives("￥R@100@，100，￥R@200@，200，100；￥R，后文【待追踪】。");
    expect(result.text).toBe(`100，100，200，200，100；${DEFAULT_TRACKING_PLACEHOLDER}，后文${DEFAULT_TRACKING_PLACEHOLDER}。`);
    const tracks = result.directives.filter((item) => item.kind === "track");
    expect(tracks.map((t) => [t.value, t.members.length])).toEqual([
      ["100", 3],
      ["200", 2],
      [DEFAULT_TRACKING_PLACEHOLDER, 2],
    ]);
  });

  it("accepts both currency symbols and any nonempty parameter without @ or newline; malformed stays literal", () => {
    expect(expandDirectives("¥R@张三@与￥R@a b@").text).toBe("张三与a b");
    for (const invalid of ["￥R@@", "￥R@张", "￥r@x@", "￥A", "￥R@a\nb@", "￥R@x"]) {
      expect(expandDirectives(invalid).text).toBe(invalid);
      expect(expandDirectives(invalid).directives).toEqual([]);
    }
  });

  it("C writes no visible characters and reports line/name for dynamic naming", () => {
    const result = expandDirectives("第一行￥C@核对金额@尾\n第二行￥C开始");
    expect(result.text).toBe("第一行尾\n第二行开始");
    expect(result.directives).toEqual([
      { kind: "correct", raw: "￥C@核对金额@", name: "核对金额", start: 3, line: 1, lineText: "第一行尾" },
      { kind: "correct", raw: "￥C", start: 8, line: 2, lineText: "第二行开始" },
    ]);
  });

  it("only commit expands; runtime.text stays raw and commit result carries expanded text and directives", () => {
    const runtime = new StateRuntime({
      config: {},
      settings: { editMode: "character", errorMode: "normal", appendTrailingNewline: false, protectCount: 0 },
    });
    runtime.adoptTextFromUI("甲￥R@100@，乙100；￥C@核对@尾", 0, 0);
    expect(runtime.text).toBe("甲￥R@100@，乙100；￥C@核对@尾");
    const committed = runtime.commitFrame();
    expect(committed?.insertedText).toBe("甲100，乙100；尾");
    expect(committed?.text).toBe("甲100，乙100；尾");
    expect(committed?.directives?.map((d) => d.kind)).toEqual(["track", "correct"]);
    expect(runtime.text).toContain("￥R@100@");
  });
});
