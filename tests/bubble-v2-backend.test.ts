import { describe, expect, it } from "vitest";
import { parseReplacementConfig, StateRuntime } from "../src/kernel";

describe("bubble v2 config prefixes and JSONC", () => {
  it("parses explicit/implicit/disabled prefixes for replacements and aliases", () => {
    const config = parseReplacementConfig(`{
      // human note only
      "replacements": ["张三", "_李四", "#王五", "#_赵六",],
      "aliases": {
        "他": ["他", "她", "它"],
        "_某": ["甲", "乙"],
        "#旧": ["旧", "旧2"],
        "#_隐": ["隐", "隐2"],
      },
    }`);
    expect(config.managedActivation).toBe(true);
    expect(config.items.map((item) => item.key)).toEqual([
      "zhang,san",
      "li,si",
      "wang,wu",
      "zhao,liu",
      "ta",
      "mou",
      "jiu",
      "yin",
    ]);
    const anchorFlags = config.items
      .filter((item) => item.kind === "normal")
      .map((item) => item.anchors?.[0]);
    expect(anchorFlags).toEqual([
      { text: "张三", enabled: true, implicit: false },
      { text: "李四", enabled: true, implicit: true },
      { text: "王五", enabled: false, implicit: false },
      { text: "赵六", enabled: false, implicit: true },
    ]);
    const aliases = config.items.filter((item) => item.kind === "alias");
    expect(aliases.map((item) => [item.sourceText, item.enabled, item.implicit])).toEqual([
      ["他", true, false],
      ["某", true, true],
      ["旧", false, false],
      ["隐", false, true],
    ]);
  });

  it("rejects illegal prefix combinations", () => {
    for (const bad of ["__张三", "_#张三", "##张三", "#__张三", "#", "_", "#_"]) {
      expect(() =>
        parseReplacementConfig({ replacements: [bad], aliases: {} }),
      ).toThrow(/前缀/);
    }
  });
});

describe("explicit alias default selection for focused alias settings", () => {
  it("chooses an existing candidate non-cyclically, persists in settings, is undoable and rejects non-targets", () => {
    const runtime = new StateRuntime({ text: "", settings: { aliasDefaults: { "li,si": "李肆" } } });
    runtime.setConfig({ aliases: { 李四: ["李四", "李肆", "里寺"] } });
    expect(runtime.setAliasDefault("li,si", "里寺")).toBe(true);
    expect(runtime.settings.aliasDefaults["li,si"]).toBe("里寺");
    expect(runtime.getAliasItems().find((item) => item.key === "li,si")?.defaultTarget).toBe("里寺");
    expect(runtime.setAliasDefault("li,si", "不存在")).toBe(false);
    expect(runtime.setAliasDefault("li,si", "里寺")).toBe(false);
    expect(runtime.undo()).toBe(true);
    expect(runtime.settings.aliasDefaults["li,si"]).toBe("李肆");
  });
});

describe("bubble v2 managed activation and priority", () => {
  const config = {
    replacements: ["张三", "_李四", "#王五", "#_赵六"],
    aliases: {
      他: ["他", "她", "它"],
      _某: ["甲", "乙"],
      旧: ["旧", "旧2"],
    },
  };

  it("only activates explicit-panel, enabled implicit, and ignores disabled entries", () => {
    const text = "张三李四王五赵六他某旧";
    const noImplicit = new StateRuntime({
      text,
      config,
      settings: { errorMode: "normal", protectCount: 0, implicitMatchesEnabled: false },
    });
    expect(noImplicit.matches).toEqual([]);
    const withImplicit = new StateRuntime({
      text,
      config,
      settings: { errorMode: "normal", protectCount: 0, implicitMatchesEnabled: true },
    });
    expect(withImplicit.matches.map((match) => match.text)).toEqual(["李四", "某"]);
    withImplicit.setBubbleLayout({
      "normal:张三": { row: 0, x: 0 },
      "alias:他": { row: 0, x: 40 },
    });
    // 张三 and 他 now have panel bubbles and are the current displayed
    // targets, so those already-correct words are neither highlighted nor
    // offered as replacements. Off-panel implicit entries still scan.
    expect(withImplicit.matches.map((match) => match.text)).toEqual(["李四", "某"]);
    // # disabled entries never appear even when implicit matches are enabled.
    expect(withImplicit.matches.some((match) => match.text === "王五" || match.text === "旧")).toBe(false);
  });

  it("promotes the anchor whose bubble is on the panel ahead of config order", () => {
    const runtime = new StateRuntime({
      text: "张三",
      config: { replacements: ["_张三", "_张叁"], aliases: {} },
      settings: {
        errorMode: "normal",
        protectCount: 0,
        implicitMatchesEnabled: true,
        bubbleLayout: { "normal:张叁": { row: 2, x: 10 } },
      },
    });
    expect(runtime.matches).toHaveLength(1);
    expect(runtime.matches[0]?.item.targets).toEqual(["张叁", "张三"]);
    expect(runtime.getFocusCandidateInfo()?.defaultTarget).toBe("张叁");
  });

  it("neither highlights nor queues wording that already equals its displayed bubble", () => {
    const runtime = new StateRuntime({
      text: "张三张叁李四李肆",
      cursor: 8,
      config: { replacements: ["张三"], aliases: { 李四: ["李四", "李肆"] } },
      settings: {
        errorMode: "normal",
        protectCount: 0,
        bubbleLayout: {
          "normal:张三": { row: 1, x: 95 },
          "alias:李四": { row: 0, x: 185 },
        },
        aliasDefaults: { "li,si": "李四" },
      },
    });
    // Correct current bubble targets 张三 and 李四 disappear completely.
    expect(runtime.matches.map((match) => match.text)).toEqual(["张叁", "李肆"]);
    expect(runtime.getCandidateQueue().map((row) => [row.match.text, row.candidates])).toEqual([
      ["李肆", ["李四", "李肆"]],
      ["张叁", ["张三"]],
    ]);
    // Changing the displayed alias target shifts suppression to the new target.
    expect(runtime.cycleAliasDefault("li,si")).toBe(true);
    expect(runtime.matches.map((match) => match.text)).toEqual(["张叁", "李四"]);
    expect(runtime.undo()).toBe(true);
    expect(runtime.matches.map((match) => match.text)).toEqual(["张叁", "李肆"]);
    // A homophone of the anchor is still highlighted and replaceable.
    expect(runtime.getCandidateQueue()[1]?.candidates).toEqual(["张三"]);
  });
});
