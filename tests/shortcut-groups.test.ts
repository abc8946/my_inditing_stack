import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createDefaultShortcutGroups, cycleShortcutGroup, emptyQuickSymbols, effectiveShortcutSymbols, normalizeShortcutGroups, shortcutGroupLabel, shortcutGroupName, shortcutGroupQueue } from "../src/kernel/shortcutGroups";
import { ShortcutGroupsStore } from "../src/extension/shortcutGroupsStore";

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
    expect(createDefaultShortcutGroups().groups).toHaveLength(5);
    expect(() => normalizeShortcutGroups({ groups: "bad", placements: null })).not.toThrow();
  });
  it("ships named built-in groups dormant except the classic group and accepts user names", () => {
    const initial = createDefaultShortcutGroups();
    expect(initial.groups.map((g) => g.name)).toEqual(["经典颜文字", "开心庆祝", "卖萌日常", "无奈吐槽", "来自小可莉丝"]);
    expect(shortcutGroupQueue(initial).map((e) => e.label)).toHaveLength(1);
    expect(initial.placements["builtin-cheerful"]).toBeUndefined();
    const named = normalizeShortcutGroups({ ...initial, groups: [{ ...initial.groups[0]!, name: "  我的工作颜文字  " }], builtinCatalogVersion: 1 });
    expect(named.groups[0]!.name).toBe("我的工作颜文字");
    expect(shortcutGroupName(named.groups[0]!)).toBe("我的工作颜文字");
    const old = normalizeShortcutGroups({ schema: 1, initialized: true, groups: [{ id: "default", symbols: { ...emptyQuickSymbols(), "5": "旧内容" } }], placements: { default: { enabled: true, row: 2, x: 8 } }, activeId: "default" });
    expect(old.builtinCatalogVersion).toBe(1);
    expect(old.groups).toHaveLength(5);
    expect(old.groups[0]).toMatchObject({ name: "经典颜文字", symbols: { "5": "旧内容" } });
    expect(old.placements.default!.row).toBe(1);
  });
  it("seeds global JSON once from legacy workspace symbols, then keeps the global file authoritative", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-groups-"));
    const file = path.join(dir, "shortcut-groups.json");
    try {
      const legacy = { ...emptyQuickSymbols(), "5": "旧工作区自定义", "6": "旧第二项" };
      const first = new ShortcutGroupsStore(file, legacy);
      expect(first.snapshot().groups[0]!.symbols["5"]).toBe("旧工作区自定义");
      expect(first.snapshot().placements.default!.enabled).toBe(true);
      const saved = first.save(first.snapshot());
      expect(fs.existsSync(file)).toBe(true);
      expect(saved.groups[0]!.symbols["6"]).toBe("旧第二项");
      const reopened = new ShortcutGroupsStore(file, { ...emptyQuickSymbols(), "5": "其他工作区别覆盖" });
      expect(reopened.snapshot().groups[0]!.symbols["5"]).toBe("旧工作区自定义");
      expect(reopened.save({ ...reopened.snapshot(), activeId: "missing-deleted" }).groups[0]!.id).toBe("default");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
