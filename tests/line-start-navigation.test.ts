import { describe, expect, it } from "vitest";
import { StateRuntime } from "../src/kernel/stateRuntime";
import { applyStateKernelCommand } from "../src/bridge/stateKernelCommands";

describe("stack-local up/down navigation lands at line start", () => {
  const source = "第一行内容\n\n第三行 abc\n第四行";
  const starts = [0, 6, 7, 15];
  it("walks every logical line including empty lines and stops at boundaries", () => {
    const runtime = new StateRuntime({ text: source });
    runtime.setSelection(4, 4);
    expect(runtime.cursor).toBe(4);
    for (const expected of starts.slice(1)) {
      expect(runtime.moveToAdjacentLineStart(1)).toBe(true);
      expect(runtime.cursor).toBe(expected);
      expect(runtime.selectionAnchor).toBeNull();
    }
    expect(runtime.moveToAdjacentLineStart(1)).toBe(false);
    expect(runtime.cursor).toBe(15);
    for (const expected of [7, 6, 0]) {
      expect(runtime.moveToAdjacentLineStart(-1)).toBe(true);
      expect(runtime.cursor).toBe(expected);
    }
    expect(runtime.moveToAdjacentLineStart(-1)).toBe(false);
    expect(runtime.text).toBe(source);
  });
  it("up from the middle of the first line goes to column zero; down from trailing newline reaches empty last line", () => {
    const runtime = new StateRuntime({ text: "abc\n" });
    runtime.setSelection(2, 2);
    expect(runtime.moveToAdjacentLineStart(-1)).toBe(true); expect(runtime.cursor).toBe(0);
    runtime.setSelection(0, 0);
    expect(runtime.moveToAdjacentLineStart(1)).toBe(true); expect(runtime.cursor).toBe(4);
    expect(runtime.text).toBe("abc\n");
  });
  it("clears a selection and kernel bridge command updates runtime cursor without changing text", () => {
    const runtime = new StateRuntime({ text: source });
    runtime.setSelection(1, 4);
    expect(runtime.selectionAnchor).not.toBeNull();
    expect(runtime.moveToAdjacentLineStart(1)).toBe(true);
    expect(runtime.cursor).toBe(6); expect(runtime.selectionAnchor).toBeNull();
    applyStateKernelCommand(runtime, { type: "move-line-start", direction: -1 });
    expect(runtime.cursor).toBe(0);
    applyStateKernelCommand(runtime, { type: "move-line-start", direction: 1 });
    expect(runtime.cursor).toBe(6);
    expect(runtime.text).toBe(source);
  });
});
