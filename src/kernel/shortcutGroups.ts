import { DEFAULT_QUICK_SYMBOLS, QUICK_SYMBOL_KEYS, normalizeQuickSymbols, type QuickSymbolKey, type QuickSymbols } from "./quickSymbols";

/** Persistent identity only; the public gid is always derived from queue order. */
export interface ShortcutGroup { id: string; symbols: QuickSymbols; }
export interface ShortcutGroupPlacement { enabled: boolean; row: 0 | 1 | 2; x: number; color?: string; }
export interface ShortcutGroupsState {
  schema: 1;
  initialized: boolean;
  groups: ShortcutGroup[];
  placements: Record<string, ShortcutGroupPlacement>;
  activeId: string | null;
}
export interface ShortcutGroupQueueEntry { group: ShortcutGroup; placement: ShortcutGroupPlacement; gid: number; active: boolean; label: string; }

export const SHORTCUT_GROUP_COLOR = "#a39ae3";
export const emptyQuickSymbols = (): QuickSymbols => Object.fromEntries(QUICK_SYMBOL_KEYS.map((key) => [key, ""])) as unknown as QuickSymbols;

export function createDefaultShortcutGroups(symbols: QuickSymbols = { ...DEFAULT_QUICK_SYMBOLS }, id = "default"): ShortcutGroupsState {
  return { schema: 1, initialized: true, groups: [{ id, symbols: normalizeQuickSymbols(symbols) }], placements: { [id]: { enabled: true, row: 0, x: 8, color: SHORTCUT_GROUP_COLOR } }, activeId: id };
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
    groups.push({ id, symbols: normalizeQuickSymbols(item.symbols) });
  }
  if (groups.length === 0) groups.push({ id: "default", symbols: { ...DEFAULT_QUICK_SYMBOLS } });
  const placements: Record<string, ShortcutGroupPlacement> = {};
  const rawPlacements = typeof raw.placements === "object" && raw.placements !== null ? raw.placements : {};
  for (const group of groups) {
    const value = (rawPlacements as Record<string, unknown>)[group.id];
    if (typeof value !== "object" || value === null) continue;
    const p = value as Partial<ShortcutGroupPlacement>;
    if (p.enabled !== true) continue;
    placements[group.id] = {
      enabled: true,
      row: p.row === 1 || p.row === 2 ? p.row : 0,
      x: typeof p.x === "number" && Number.isFinite(p.x) ? Math.max(0, Math.round(p.x)) : 8,
      ...(typeof p.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(p.color) ? { color: p.color } : {}),
    };
  }
  const activeId = typeof raw.activeId === "string" && groups.some((g) => g.id === raw.activeId) ? raw.activeId : (groups.find((g) => placements[g.id]?.enabled)?.id ?? null);
  return { schema: 1, initialized: raw.initialized !== false, groups, placements, activeId };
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
