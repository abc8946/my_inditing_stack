import { describe, expect, it } from "vitest";
import { StateRuntime, transformVoiceClosure } from "../src/kernel";

function voiceRuntime(punctuation: "keep" | "clear", numbers: "keep" | "chinese" = "chinese"): StateRuntime {
  return new StateRuntime({
    text: "",
    config: {},
    settings: { errorMode: "high", voiceSuiteEnabled: true, voicePunctuationMode: punctuation, voiceNumberMode: numbers, editMode: "token", protectCount: 0 },
  });
}
function typeInto(runtime: StateRuntime, text: string): void {
  for (const char of text) runtime.dispatch({ kind: "text-input", text: char });
}

describe("voice closure transform", () => {
  it("keep keeps punctuation and clear removes only selected pause punctuation, never '.' or numeric separators", () => {
    const raw = "第12章，摄氏3.14度。30%！8:30、好；结束：";
    expect(transformVoiceClosure(raw, { punctuation: "keep", numbers: "keep" })).toBe(raw);
    expect(transformVoiceClosure(raw, { punctuation: "clear", numbers: "chinese" })).toBe("第十二章摄氏三点一四度百分之三十8:30好结束");
    expect(transformVoiceClosure("3.14?，1,000，7：30", { punctuation: "clear", numbers: "keep" })).toBe("3.141,0007：30");
  });
  it("protects valid directive arguments", () => {
    const raw = "￥M@100元@，100元。￥R@100@？￥C@名称：核对@！";
    expect(transformVoiceClosure(raw, { punctuation: "clear", numbers: "chinese" })).toBe("￥M@100元@一百元￥R@100@￥C@名称：核对@");
  });
});

describe("voice suite integrated into standard high window", () => {
  it("first Space opens ordinary H3-V review at the left edge; arrows remain ordinary navigation", () => {
    const runtime = voiceRuntime("keep");
    typeInto(runtime, "x第12章，天气好。");
    runtime.dispatch({ kind: "key-press", key: "Space" });
    expect(runtime.activeFence?.lifecycle).toBe("window");
    expect(runtime.text).toBe("第十二章，天气好。");
    expect(runtime.cursor).toBe(0);
    expect(runtime.selectionAnchor).toBeNull();
    const first = runtime.cursor;
    runtime.dispatch({ kind: "key-press", key: "ArrowRight" });
    expect(runtime.cursor).toBeGreaterThan(first);
    runtime.dispatch({ kind: "key-press", key: "Backspace" });
    expect(runtime.text.length).toBeLessThan("第十二章，天气好。".length);
  });
  it("clear mode transform is one undoable closure transaction; undo restores punctuation and the open H2", () => {
    const runtime = voiceRuntime("clear");
    typeInto(runtime, "x他花了3.14元，买了30%！");
    const raw = runtime.text;
    runtime.dispatch({ kind: "key-press", key: "Space" });
    expect(runtime.activeFence?.lifecycle).toBe("window");
    expect(runtime.text).toBe("他花了三点一四元买了百分之三十");
    expect(runtime.cursor).toBe(0);
    expect(runtime.undo()).toBe(true);
    expect(runtime.text).toBe(raw);
    expect(runtime.activeFence?.lifecycle).toBe("open");
  });
  it("voice suite disabled: ordinary H3 behavior and cursor position are preserved", () => {
    const runtime = new StateRuntime({ text: "", config: {}, settings: { errorMode: "high", editMode: "token", protectCount: 0 } });
    typeInto(runtime, "x第12章，好。");
    runtime.dispatch({ kind: "key-press", key: "Space" });
    expect(runtime.text).toBe("第12章，好。");
    expect(runtime.cursor).toBe(runtime.text.length);
    runtime.dispatch({ kind: "key-press", key: "Enter" });
    expect(runtime.activeFence).toBeNull();
  });
});
