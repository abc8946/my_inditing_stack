import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { QuickSuggestionStore } from "../src/quickSuggestions/store";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fresh(): QuickSuggestionStore { const dir = mkdtempSync(join(tmpdir(), "ts-qs-")); dirs.push(dir); return new QuickSuggestionStore(join(dir, "quick.json")); }

describe("quick suggestion capture and M registration model", () => {
  it("captures same source/result once, increments usage, keeps different results as separate bubbles", () => {
    const store = fresh();
    const a = store.capture("renshen", "妊娠", "a", 1);
    expect(a).toMatchObject({ enabled: true, row: 0, count: 1, origin: "auto" });
    expect(store.capture("renshen", "妊娠", "dup", 2)).toMatchObject({ id: "a", count: 2 });
    const b = store.capture("renshen", "人参", "b", 3);
    expect(b.target).toBe("人参"); expect(store.pendingEntries()).toHaveLength(2);
  });
  it("M registers target idempotently, defaults implicit enabled rows 0/1, never auto-replace third row", () => {
    const store = fresh();
    expect(store.registerManual("妊娠", "ren shen", "m1", 1)).toMatchObject({ created: true, reactivated: false });
    expect(store.registerManual("妊娠", "ren shen", "m2", 2)).toMatchObject({ created: false, reactivated: false });
    expect(store.snapshot().entries).toHaveLength(1);
    expect(store.snapshot().entries[0]).toMatchObject({ origin: "manual", enabled: true, row: 0, count: 0 });
    expect(store.autoReplaceTargets()).toEqual([]);
    expect(store.trash("m1")).toBe(true);
    expect(store.pendingEntries()).toHaveLength(0);
    expect(store.registerManual("妊娠", "ren shen", "m3", 3)).toMatchObject({ reactivated: true, entry: { enabled: true, row: 0 } });
    expect(store.pendingEntries()).toHaveLength(1);
  });
  it("manual registration merges with an auto captured target and only third-row active entries are auto targets", () => {
    const store = fresh();
    store.capture("cuican", "璀璨", "a", 1);
    expect(store.registerManual("璀璨", "cui can", "m", 2)).toMatchObject({ created: false, reactivated: false });
    expect(store.snapshot().entries[0]).toMatchObject({ origin: "both", triggers: ["cuican", "cui can"], count: 1 });
    expect(store.snapshot().entries[0]).not.toHaveProperty("row", 2);
  });
  it("user dragging controls enabled state, row/x/color and third-row auto-replace eligibility", () => {
    const store = fresh();
    store.registerManual("妊娠", "renshen", "m", 1);
    expect(store.setPlacement("m", { row: 2, x: 88.4, color: "#55c6c0" }, 2)).toMatchObject({ enabled: true, row: 2, x: 88, color: "#55c6c0" });
    expect(store.autoReplaceTargets().map((entry) => entry.target)).toEqual(["妊娠"]);
    expect(store.setPlacement("m", { row: 1, x: 25 }, 3)).toMatchObject({ enabled: true, row: 1, x: 25 });
    expect(store.autoReplaceTargets()).toEqual([]);
    expect(store.trash("m")).toBe(true);
    expect(store.restore("m")).toBe(true);
    expect(store.snapshot().entries[0]).toMatchObject({ enabled: true, row: 1, x: 25, color: "#55c6c0" });
    expect(store.setPlacement("missing", { row: 0 })).toBeNull();
  });
});
