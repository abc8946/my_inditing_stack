import { describe, expect, it } from "vitest";
import { StateRuntime } from "../src/kernel";

function editor(
  editMode: "character" | "token" = "character",
  text = "",
  cursor = text.length,
) {
  return new StateRuntime({
    text,
    cursor,
    config: {},
    settings: {
      editMode,
      deletionFollowsMovement: true,
      errorMode: "normal",
      protectCount: 0,
    },
  });
}

describe("V12 keymap redesign: linked deletion granularity", () => {
  it("deletion follows movement by default and can be pinned independently", () => {
    const runtime = editor();
    expect(runtime.settings.backspaceSuite).toBe("character");
    expect(runtime.settings.deletionFollowsMovement).toBe(true);

    runtime.setEditMode("token");
    expect(runtime.settings.backspaceSuite).toBe("token-boundary");
    runtime.setEditMode("character");
    expect(runtime.settings.backspaceSuite).toBe("character");

    runtime.setBackspaceSuite("token-boundary");
    expect(runtime.settings.deletionFollowsMovement).toBe(false);
    runtime.setEditMode("token");
    expect(runtime.settings.backspaceSuite).toBe("token-boundary");
    runtime.setEditMode("character");
    expect(runtime.settings.backspaceSuite).toBe("token-boundary");

    runtime.setDeletionFollowsMovement(true);
    expect(runtime.settings.backspaceSuite).toBe("character");
  });

  it("effective unit and its inverse delete independently of editMode", () => {
    const charUnit = editor("character", "hello world");
    expect(charUnit.deleteByUnit(-1, "char")).toBe(true);
    expect(charUnit.text).toBe("hello worl");
    expect(charUnit.deleteByUnit(-1, "token")).toBe(true);
    expect(charUnit.text).toBe("hello ");
    expect(charUnit.undo()).toBe(true);
    expect(charUnit.text).toBe("hello worl");
    expect(charUnit.undo()).toBe(true);
    expect(charUnit.text).toBe("hello world");

    const forward = editor("character", "hello world", 0);
    expect(forward.deleteByUnit(1, "token")).toBe(true);
    expect(forward.text).toBe(" world");
    expect(forward.deleteByUnit(1, "char")).toBe(true);
    expect(forward.text).toBe("world");
  });

  it("deletes a selection first regardless of requested unit", () => {
    const runtime = editor("token", "hello world");
    runtime.setSelection(6, 11);
    expect(runtime.deleteByUnit(-1, "char")).toBe(true);
    expect(runtime.text).toBe("hello ");
    expect(runtime.cursor).toBe(6);
  });
});

describe("V12 keymap redesign: high-miss deletion inheritance", () => {
  it("uses ordinary deletion in H1, H2 and keeps H3 as a live window", () => {
    const runtime = editor();
    runtime.setErrorMode("high");
    runtime.adoptTextFromUI("hello world", 11, 11);
    expect(runtime.activeFence?.lifecycle).toBe("open");
    runtime.setSelection(0, 0);
    expect(runtime.deleteByUnit(1, "token")).toBe(true);
    expect(runtime.text).toBe(" world");
    expect(runtime.activeFence?.lifecycle).toBe("open");
    runtime.setSelection(runtime.text.length, runtime.text.length);
    expect(runtime.deleteByUnit(-1, "token")).toBe(true);
    expect(runtime.text).toBe(" ");
    expect(runtime.activeFence?.lifecycle).toBe("open");
    expect(runtime.deleteByUnit(-1, "token")).toBe(true);
    expect(runtime.text).toBe("");
    expect(runtime.activeFence).toBeNull();

    runtime.dispatch({ kind: "text-input", text: "xy" });
    runtime.dispatch({ kind: "key-press", key: "Space" });
    expect(runtime.activeFence?.lifecycle).toBe("window");
    expect(runtime.deleteByUnit(-1, "char")).toBe(true);
    expect(runtime.text).toBe("x");
    expect(runtime.activeFence?.lifecycle).toBe("window");
  });

  it("auto-settles an emptied open fence but keeps an emptied H3 window", () => {
    const runtime = editor();
    runtime.setErrorMode("high");
    runtime.adoptTextFromUI("ab", 2, 2);
    expect(runtime.activeFence?.lifecycle).toBe("open");
    expect(runtime.deleteByUnit(-1, "token")).toBe(true);
    expect(runtime.text).toBe("");
    expect(runtime.activeFence).toBeNull();
    expect(runtime.settings.errorMode).toBe("high");
    expect(runtime.tailSentinel).not.toBeNull();

    runtime.dispatch({ kind: "text-input", text: "xy" });
    runtime.dispatch({ kind: "key-press", key: "Space" });
    expect(runtime.activeFence?.lifecycle).toBe("window");
    expect(runtime.deleteByUnit(-1, "token")).toBe(true);
    expect(runtime.text).toBe("");
    expect(runtime.activeFence?.lifecycle).toBe("window");
  });
});

describe("V12 keymap redesign: window movement and structural edits", () => {
  function windowRuntime(text = "alpha beta") {
    const runtime = editor();
    runtime.setErrorMode("high");
    runtime.adoptTextFromUI(text, text.length, text.length);
    runtime.dispatch({ kind: "key-press", key: "Space" });
    return runtime;
  }

  it("wraps plain or inverse-unit right movement only in H3", () => {
    const open = editor();
    open.setErrorMode("high");
    open.adoptTextFromUI("alpha", 5, 5);
    expect(open.activeFence?.lifecycle).toBe("open");
    expect(open.moveByUnit("char", 1)).toBe(false);
    expect(open.cursor).toBe(5);

    const runtime = windowRuntime();
    const start = runtime.activeFence?.fenceStart;
    expect(start).toBe(0);
    expect(runtime.moveByUnit("char", 1)).toBe(true);
    expect(runtime.cursor).toBe(start);
    runtime.setSelection(runtime.text.length, runtime.text.length);
    expect(runtime.moveByUnit("char", 1)).toBe(true);
    expect(runtime.cursor).toBe(start);
    runtime.setSelection(runtime.text.length, runtime.text.length);
    expect(runtime.moveByUnit("token", 1)).toBe(true);
    expect(runtime.cursor).toBe(start);
    expect(runtime.moveByUnit("token", 1)).toBe(true);
    expect(runtime.cursor).toBeGreaterThan(start!);
    // Selection movement never wraps: at end-1 Shift+Right reaches the end.
    runtime.setSelection(runtime.text.length - 1, runtime.text.length - 1);
    expect(runtime.moveByUnit("char", 1, true)).toBe(true);
    expect(runtime.cursor).toBe(runtime.text.length);
    expect(runtime.selectionAnchor).toBe(runtime.text.length - 1);
  });

  it("allows grab/swap in high-miss standby, H2 and H3 as one undo step", () => {
    const standby = editor("character", "你好，。世界");
    standby.setErrorMode("high");
    standby.setSelection(3, 4);
    expect(standby.grabMove(-1)).toBe(true);
    expect(standby.text).toBe("你好。，世界");
    expect(standby.undo()).toBe(true);
    expect(standby.text).toBe("你好，。世界");

    const runtime = windowRuntime("hello ab");
    runtime.setSelection(7, 7);
    expect(runtime.activeFence?.lifecycle).toBe("window");
    const before = runtime.text;
    expect(runtime.grabMove(-1)).toBe(true);
    expect(runtime.text).not.toBe(before);
    expect(runtime.activeFence?.lifecycle).toBe("window");
    expect(runtime.activeFence?.fenceStart).toBe(0);
    expect(runtime.undo()).toBe(true);
    expect(runtime.text).toBe(before);

    runtime.setSelection(runtime.text.length, runtime.text.length);
    expect(runtime.windowRangeOverwrite(-1)).toBe(true);
    expect(runtime.getWindowInfo()?.overwriteStarted).toBe(true);
    expect(runtime.grabMove(-1)).toBe(false);
  });
});
