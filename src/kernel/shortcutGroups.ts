import { DEFAULT_QUICK_SYMBOLS, QUICK_SYMBOL_KEYS, normalizeQuickSymbols, type QuickSymbolKey, type QuickSymbols } from "./quickSymbols";

/** Persistent identity only; the public gid is always derived from queue order. */
export interface ShortcutGroup { id: string; name?: string; symbols: QuickSymbols; }
export interface ShortcutGroupPlacement { enabled: boolean; row: 0 | 1 | 2; x: number; color?: string; }
export interface ShortcutGroupsState {
  schema: 1;
  initialized: boolean;
  groups: ShortcutGroup[];
  placements: Record<string, ShortcutGroupPlacement>;
  activeId: string | null;
  /** Version of the named built-in catalog already offered in this global store. */
  builtinCatalogVersion?: 1;
}
export interface ShortcutGroupQueueEntry { group: ShortcutGroup; placement: ShortcutGroupPlacement; gid: number; active: boolean; label: string; }

export const SHORTCUT_GROUP_COLOR = "#a39ae3";
export const emptyQuickSymbols = (): QuickSymbols => Object.fromEntries(QUICK_SYMBOL_KEYS.map((key) => [key, ""])) as unknown as QuickSymbols;

/** Native named presets offered once; only the classic group is initially pinned. */
export const BUILTIN_NAMED_GROUPS: ReadonlyArray<{ id: string; name: string; symbols: QuickSymbols; enabled: boolean }> = [
  { id: "default", name: "经典颜文字", enabled: true, symbols: { ...DEFAULT_QUICK_SYMBOLS } },
  { id: "builtin-cheerful", name: "开心庆祝", enabled: false, symbols: { "5": "ヽ(✿ﾟ▽ﾟ)ノ", "6": "\\(≧▽≦)/", "7": "ヾ(≧▽≦*)o", "8": "(*^▽^*)", "9": "ヽ(o＾▽＾o)ノ", "0": "(๑˃ᴗ˂)ﻭ", "-": "＼(＾▽＾)／", "=": "✧*｡٩(ˊᗜˋ*)و✧*｡" } },
  { id: "builtin-cute", name: "卖萌日常", enabled: false, symbols: { "5": "(｡･ω･｡)ﾉ♡", "6": "(๑•́ ₃ •̀๑)", "7": "(づ｡◕‿‿◕｡)づ", "8": "(｡•̀ᴗ-)✧", "9": "ฅ^•ﻌ•^ฅ", "0": "(｡>﹏<｡)", "-": "(´,,•ω•,,)♡", "=": "(≧ω≦)" } },
  { id: "builtin-shrug", name: "无奈吐槽", enabled: false, symbols: { "5": "(￣▽￣)\"", "6": "╮(╯▽╰)╭", "7": "(；一_一)", "8": "(╯‵□′)╯︵┻━┻", "9": "(｡･∀･)ﾉﾞ", "0": "(￣ω￣;)", "-": "（´Д`）", "=": "(ノへ￣、)" } },
];

export function shortcutGroupName(group: Pick<ShortcutGroup, "name" | "symbols">): string {
  const name = typeof group.name === "string" ? group.name.trim() : "";
  return name || shortcutGroupLabel(group.symbols);
}

export function createDefaultShortcutGroups(symbols: QuickSymbols = { ...DEFAULT_QUICK_SYMBOLS }, id = "default"): ShortcutGroupsState {
  if (id !== "default") return { schema: 1, initialized: true, builtinCatalogVersion: 1, groups: [{ id, name: "自定义组", symbols: normalizeQuickSymbols(symbols) }], placements: { [id]: { enabled: true, row: 0, x: 8, color: SHORTCUT_GROUP_COLOR } }, activeId: id };
  const groups: ShortcutGroup[] = BUILTIN_NAMED_GROUPS.map((preset) => ({ id: preset.id, name: preset.name, symbols: preset.id === id ? normalizeQuickSymbols(symbols) : { ...preset.symbols } }));
  const placements: Record<string, ShortcutGroupPlacement> = {};
  for (const preset of BUILTIN_NAMED_GROUPS) if (preset.enabled) placements[preset.id] = { enabled: true, row: 0, x: 8, color: SHORTCUT_GROUP_COLOR };
  return { schema: 1, initialized: true, builtinCatalogVersion: 1, groups, placements, activeId: id };
}

export function normalizeShortcutGroups(input: unknown): ShortcutGroupsState {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return createDefaultShortcutGroups();
  const raw = input as Partial<ShortcutGroupsState>;
  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];
  const seen = new Set<string>();
  const groups: ShortcutGroup[] = [];
  for (const item of rawGroups) {
    if (typeof item !== "object" || item === null) continue;
    const id = typeof item.id === "string" && item.id.length > 0 && item.id.length <= 80 ? item.id : `group-${groups.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
    groups.push({ id, ...(name ? { name } : {}), symbols: normalizeQuickSymbols(item.symbols) });
  }
  if (groups.length === 0) groups.push({ id: "default", name: "经典颜文字", symbols: { ...DEFAULT_QUICK_SYMBOLS } });
  let catalog = raw.builtinCatalogVersion === 1 ? 1 : 0;
  if (catalog === 0) {
    // One-time upgrade: native named presets appear dormant; never overwrite existing groups.
    const defaultGroup = groups.find((g) => g.id === "default"); if (defaultGroup && !defaultGroup.name) defaultGroup.name = "经典颜文字";
    for (const preset of BUILTIN_NAMED_GROUPS) if (!groups.some((g) => g.id === preset.id)) { groups.push({ id: preset.id, name: preset.name, symbols: { ...preset.symbols } }); catalog = 1; }
    if (groups.some((g) => BUILTIN_NAMED_GROUPS.some((p) => p.id === g.id))) catalog = 1;
  }
  const placements: Record<string, ShortcutGroupPlacement> = {};
  const rawPlacements = typeof raw.placements === "object" && raw.placements !== null ? raw.placements : {};
  for (const group of groups) {
    const value = (rawPlacements as Record<string, unknown>)[group.id];
    if (typeof value !== "object" || value === null) continue;
    const p = value as Partial<ShortcutGroupPlacement>;
    const row = p.row === 2 || p.row === 1 ? 1 : 0; // no third-row placement: legacy row 2 folds back into row 1
    placements[group.id] = {
      enabled: p.enabled === true,
      row,
      x: typeof p.x === "number" && Number.isFinite(p.x) ? Math.max(0, Math.round(p.x)) : 8,
      ...(typeof p.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(p.color) ? { color: p.color } : {}),
    };
  }
  const activeId = typeof raw.activeId === "string" && groups.some((g) => g.id === raw.activeId) ? raw.activeId : (groups.find((g) => placements[g.id]?.enabled)?.id ?? null);
  return { schema: 1, initialized: raw.initialized !== false, ...(catalog === 1 ? { builtinCatalogVersion: 1 as const } : {}), groups, placements, activeId };
}

export function shortcutGroupLabel(symbols: Partial<QuickSymbols>): string {
  for (const key of QUICK_SYMBOL_KEYS) if (typeof symbols[key] === "string" && symbols[key]!.length > 0) return symbols[key]!;
  return "空白组";
}

/** Enabled groups ordered row → x → stable id. gid is recomputed every call and never stored. */
export function shortcutGroupQueue(state: ShortcutGroupsState): ShortcutGroupQueueEntry[] {
  const enabled = state.groups.filter((group) => state.placements[group.id]?.enabled === true).sort((a, b) => state.placements[a.id]!.row - state.placements[b.id]!.row || state.placements[a.id]!.x - state.placements[b.id]!.x || a.id.localeCompare(b.id));
  const activeId = enabled.some((g) => g.id === state.activeId) ? state.activeId : (enabled[0]?.id ?? null);
  return enabled.map((group, index) => ({ group, placement: state.placements[group.id]!, gid: index + 1, active: group.id === activeId, label: shortcutGroupLabel(group.symbols) }));
}

export function effectiveShortcutSymbols(state: ShortcutGroupsState): QuickSymbols {
  const activeId = shortcutGroupQueue(state).find((entry) => entry.active)?.group.id;
  return state.groups.find((g) => g.id === activeId)?.symbols ?? emptyQuickSymbols();
}

export function cycleShortcutGroup(state: ShortcutGroupsState, direction: -1 | 1): ShortcutGroupsState {
  const queue = shortcutGroupQueue(state);
  if (queue.length <= 1) return state;
  const current = queue.findIndex((entry) => entry.active);
  const next = queue[(Math.max(0, current) + direction + queue.length) % queue.length]!;
  return { ...state, activeId: next.group.id };
}

export function groupSymbolsForKeys(values: UnknownRecord): QuickSymbols {
  return Object.fromEntries(QUICK_SYMBOL_KEYS.map((key) => [key, typeof values[key] === "string" ? values[key] : ""])) as unknown as QuickSymbols;
}
type UnknownRecord = Record<string, unknown>;
