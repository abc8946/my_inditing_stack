import { describe, expect, it } from "vitest";
import { createDefaultShortcutGroups, cycleShortcutGroup, emptyQuickSymbols, effectiveShortcutSymbols, normalizeShortcutGroups, shortcutGroupLabel, shortcutGroupQueue } from "../src/kernel/shortcutGroups";

const group = (id: string, five: string) => ({ id, symbols: { ...emptyQuickSymbols(), "5": five } });
const state = () => normalizeShortcutGroups({
  schema: 1, initialized: true,
  groups: [group("a", "甲"), group("b", "乙"), group("c", "丙"), group("d", "丁")],
  placements: { a: { enabled: true, row: 1, x: 18 }, b: { enabled: true, row: 0, x: 80 }, c: { enabled: false, row: 0, x: 1 }, d: { enabled: true, row: 0, x: 20 } },
  activeId: "a",
});

describe("global shortcut character groups", () => {
  it("seeds one enabled built-in group with dynamic gid 1", () => {
    const initial = createDefaultShortcutGroups();
    expect(shortcutGroupQueue(initial)).toMatchObject([{ gid: 1, active: true, placement: { enabled: true, row: 0, x: 8 } }]);
    expect(effectiveShortcutSymbols(initial)["5"]).toContain("๑");
  });
  it("derives gid by row then x, skips dormant groups and never stores gid", () => {
    const s = state();
    expect(shortcutGroupQueue(s).map((e) => [e.group.id, e.gid])).toEqual([["d", 1], ["b", 2], ["a", 3]]);
    expect(s.placements.c).toMatchObject({ enabled: false, row: 0, x: 1 });
    expect(JSON.stringify(s)).not.toContain("gid");
    const moved = normalizeShortcutGroups({ ...s, placements: { ...s.placements, d: { ...s.placements.d, x: 200 } } });
    expect(shortcutGroupQueue(moved).map((e) => [e.group.id, e.gid])).toEqual([["b", 1], ["d", 2], ["a", 3]]);
    expect(effectiveShortcutSymbols(moved)["5"]).toBe("甲");
  });
  it("cycles only enabled groups in both directions and wraps", () => {
    const s = state();
    const down1 = cycleShortcutGroup(s, 1);
    expect(down1.activeId).toBe("d");
    const down2 = cycleShortcutGroup(down1, 1);
    expect(down2.activeId).toBe("b");
    expect(cycleShortcutGroup(down2, -1).activeId).toBe("d");
    expect(cycleShortcutGroup(cycleShortcutGroup(down2, 1), 1).activeId).toBe("d");
  });
  it("falls back to first enabled group if active is dormant, and all-disabled yields empty mappings", () => {
    const s = state();
    expect(effectiveShortcutSymbols({ ...s, activeId: "c" })["5"]).toBe("丁");
    const none = normalizeShortcutGroups({ ...s, placements: Object.fromEntries(Object.entries(s.placements).map(([id, p]) => [id, { ...p, enabled: false }])), activeId: "a" });
    expect(shortcutGroupQueue(none)).toEqual([]);
    expect(Object.values(effectiveShortcutSymbols(none)).every((v) => v === "")).toBe(true);
    expect(cycleShortcutGroup(none, 1)).toBe(none);
  });
  it("uses full first non-empty option as label and sanitizes malformed persisted data", () => {
    expect(shortcutGroupLabel({ ...emptyQuickSymbols(), "6": "(￣▽￣)ノ", "7": "其他" })).toBe("(￣▽￣)ノ");
    expect(shortcutGroupLabel(emptyQuickSymbols())).toBe("空白组");
    expect(createDefaultShortcutGroups().groups).toHaveLength(1);
    expect(() => normalizeShortcutGroups({ groups: "bad", placements: null })).not.toThrow();
  });
});
