import * as fs from "node:fs";
import * as path from "node:path";
import type { BackspaceSuite, BubblePlacement, EditMode, ErrorMode } from "../kernel";
import { DEFAULT_QUICK_SYMBOLS, customQuickSymbolKeys, normalizeQuickSymbolCustomKeys, normalizeQuickSymbols, type QuickSymbolKey, type QuickSymbols } from "../kernel/quickSymbols";

export type UiProfile = "novice" | "novice-full" | "advanced";

export interface WorkspaceUiConfig {
  profile: UiProfile;
  editMode: EditMode;
  errorMode: ErrorMode;
  /** Effective deletion unit when backspaceSuite is character/token-boundary. */
  backspaceSuite: BackspaceSuite;
  /** Default true: F2 changes both movement and deletion granularity. */
  deletionFollowsMovement: boolean;
  /** Legacy opt-in for the old four-character protected tail (default off). */
  tailProtectionEnabled: boolean;
  entryReplaceEnabled: boolean;
  /** V12 aliases pinned as default-word bubbles on the function panel. */
  pinnedAliases: string[];
  /** V12 per-alias default word overrides. */
  aliasDefaults: Record<string, string>;
  /** Bubble v2: persistent three-row panel layout keyed by stable entry identity. */
  bubbleLayout: Record<string, BubblePlacement>;
  /** Whether entries declared implicit with `_` may work without a panel bubble. */
  implicitMatchesEnabled: boolean;
  /** High-miss window normal-end auto replacement master switch. */
  highMissAutoReplaceEnabled: boolean;
  /** Ctrl+5…= ordinary-string macros, editable in the left settings view or JSON. */
  quickSymbols: QuickSymbols;
  /** Shortcut mappings explicitly set by the user; built-ins stay key-only. */
  quickSymbolCustomKeys: QuickSymbolKey[];
  /** One-time bootstrap marker for the advanced-mode pronoun bubble. */
  bubblePanelInitialized: boolean;
}

/** User-confirmed V12 workspace file, separate from replacement config. */
export const WORKSPACE_UI_CONFIG_PATH = ".vscode/text-creation-input-stack.json";

/**
 * New-user defaults for V12: character mode, ordinary editing, character
 * Backspace. Legacy entry-replacement and high-miss Y1 are opt-in features.
 */
export const DEFAULT_WORKSPACE_UI_CONFIG: WorkspaceUiConfig = {
  profile: "novice",
  editMode: "character",
  errorMode: "normal",
  backspaceSuite: "character",
  deletionFollowsMovement: true,
  tailProtectionEnabled: false,
  entryReplaceEnabled: false,
  pinnedAliases: [],
  aliasDefaults: {},
  bubbleLayout: {},
  implicitMatchesEnabled: true,
  highMissAutoReplaceEnabled: true,
  quickSymbols: { ...DEFAULT_QUICK_SYMBOLS },
  quickSymbolCustomKeys: [],
  bubblePanelInitialized: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Parse a workspace config object. Supports the documented flat shape and a
 * `recommended` block (flat values override it). Unknown keys are ignored;
 * invalid values fall back to the safe V12 default.
 */
export function parseWorkspaceUiConfig(input: unknown): WorkspaceUiConfig {
  const result: WorkspaceUiConfig = { ...DEFAULT_WORKSPACE_UI_CONFIG };
  let explicitDeletionLink = false;
  if (!isRecord(input)) {
    return result;
  }
  const sources: Array<Record<string, unknown>> = [];
  if (isRecord(input.recommended)) {
    sources.push(input.recommended);
  }
  sources.push(input);
  for (const source of sources) {
    if (source.profile === "novice" || source.profile === "novice-full" || source.profile === "advanced") {
      // Files written before the three-mode UI have no schema marker. Their
      // "novice" was the full guided layout, so migrate it to novice-full.
      result.profile = source.profile === "novice" && input.profileVersion !== 2 ? "novice-full" : source.profile;
    }
    if (source.editMode === "character" || source.editMode === "token") {
      result.editMode = source.editMode;
    }
    if (source.errorMode === "normal" || source.errorMode === "high") {
      result.errorMode = source.errorMode;
    }
    if (source.backspaceSuite === "character" || source.backspaceSuite === "token-boundary") {
      result.backspaceSuite = source.backspaceSuite;
    }
    if (typeof source.deletionFollowsMovement === "boolean") {
      result.deletionFollowsMovement = source.deletionFollowsMovement;
      explicitDeletionLink = true;
    }
    if ("tailProtectionEnabled" in source) {
      result.tailProtectionEnabled = pickBoolean(
        source.tailProtectionEnabled,
        result.tailProtectionEnabled,
      );
    }
    if ("entryReplaceEnabled" in source) {
      result.entryReplaceEnabled = pickBoolean(
        source.entryReplaceEnabled,
        result.entryReplaceEnabled,
      );
    }
    if (Array.isArray(source.pinnedAliases)) {
      result.pinnedAliases = source.pinnedAliases.filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      );
    }
    if (isRecord(source.aliasDefaults)) {
      const defaults: Record<string, string> = {};
      for (const [key, value] of Object.entries(source.aliasDefaults)) {
        if (typeof value === "string" && value.length > 0) {
          defaults[key] = value;
        }
      }
      result.aliasDefaults = defaults;
    }
    if ("implicitMatchesEnabled" in source) {
      result.implicitMatchesEnabled = pickBoolean(
        source.implicitMatchesEnabled,
        result.implicitMatchesEnabled,
      );
    }
    if ("highMissAutoReplaceEnabled" in source) {
      result.highMissAutoReplaceEnabled = pickBoolean(
        source.highMissAutoReplaceEnabled,
        result.highMissAutoReplaceEnabled,
      );
    }
    if (isRecord(source.quickSymbols)) {
      result.quickSymbols = normalizeQuickSymbols(source.quickSymbols);
      result.quickSymbolCustomKeys = [...new Set([...result.quickSymbolCustomKeys, ...customQuickSymbolKeys(source.quickSymbols)])];
    }
    if (source.quickSymbolCustomKeys !== undefined) {
      result.quickSymbolCustomKeys = normalizeQuickSymbolCustomKeys(source.quickSymbolCustomKeys);
    }
    if ("bubblePanelInitialized" in source) {
      result.bubblePanelInitialized = pickBoolean(
        source.bubblePanelInitialized,
        result.bubblePanelInitialized,
      );
    }
    if (isRecord(source.bubbleLayout)) {
      const layout: Record<string, BubblePlacement> = {};
      for (const [identity, raw] of Object.entries(source.bubbleLayout)) {
        if (!isRecord(raw)) continue;
        const row = raw.row;
        const x = raw.x;
        if (row !== 0 && row !== 1 && row !== 2) continue;
        if (typeof x !== "number" || !Number.isFinite(x)) continue;
        const placement: BubblePlacement = { row, x };
        if (typeof raw.color === "string" && raw.color.length > 0) {
          placement.color = raw.color;
        }
        layout[identity] = placement;
      }
      result.bubbleLayout = layout;
    }
  }
  if (!explicitDeletionLink) {
    // Legacy migration: no explicit link field means the old persisted
    // backspaceSuite was independent. Equal old values express the common
    // default and become linked; only a real mismatch remains pinned.
    const oldEffective =
      result.backspaceSuite === "character" ? "character" : "token";
    result.deletionFollowsMovement = oldEffective === result.editMode;
  }
  if (result.deletionFollowsMovement) {
    result.backspaceSuite =
      result.editMode === "character" ? "character" : "token-boundary";
  }
  return result;
}

/** Read the workspace file synchronously; missing/malformed means defaults. */
export function loadWorkspaceUiConfig(workspaceFolderPath: string | undefined): WorkspaceUiConfig {
  if (!workspaceFolderPath) {
    return { ...DEFAULT_WORKSPACE_UI_CONFIG };
  }
  try {
    const file = path.join(workspaceFolderPath, WORKSPACE_UI_CONFIG_PATH);
    const text = fs.readFileSync(file, "utf8");
    return parseWorkspaceUiConfig(JSON.parse(text));
  } catch {
    return { ...DEFAULT_WORKSPACE_UI_CONFIG };
  }
}

/**
 * Persist the chosen layout profile into the workspace UI config, preserving
 * the other existing fields. Returns false when there is no workspace folder
 * or the file cannot be written.
 */
export function saveWorkspaceUiProfile(
  workspaceFolderPath: string | undefined,
  profile: UiProfile,
): boolean {
  return updateWorkspaceConfig(workspaceFolderPath, { profile, profileVersion: 2 });
}

function updateWorkspaceConfig(
  workspaceFolderPath: string | undefined,
  changes: Record<string, unknown>,
): boolean {
  if (!workspaceFolderPath) {
    return false;
  }
  try {
    const file = path.join(workspaceFolderPath, WORKSPACE_UI_CONFIG_PATH);
    let existing: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      if (isRecord(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = {};
    }
    Object.assign(existing, changes);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist all V12 controls from the sidebar settings view. Unknown keys in
 * the existing file are preserved; only the known V12 fields are overwritten.
 */
export function saveWorkspaceUiConfig(
  workspaceFolderPath: string | undefined,
  config: WorkspaceUiConfig,
): boolean {
  const normalized = parseWorkspaceUiConfig({ ...config, profileVersion: 2 });
  return updateWorkspaceConfig(workspaceFolderPath, {
    profile: normalized.profile,
    profileVersion: 2,
    editMode: normalized.editMode,
    errorMode: normalized.errorMode,
    backspaceSuite: normalized.backspaceSuite,
    deletionFollowsMovement: normalized.deletionFollowsMovement,
    tailProtectionEnabled: normalized.tailProtectionEnabled,
    entryReplaceEnabled: normalized.entryReplaceEnabled,
    pinnedAliases: [...normalized.pinnedAliases],
    aliasDefaults: { ...normalized.aliasDefaults },
    bubbleLayout: { ...normalized.bubbleLayout },
    implicitMatchesEnabled: normalized.implicitMatchesEnabled,
    highMissAutoReplaceEnabled: normalized.highMissAutoReplaceEnabled,
    quickSymbols: { ...normalized.quickSymbols },
    quickSymbolCustomKeys: [...normalized.quickSymbolCustomKeys],
    bubblePanelInitialized: normalized.bubblePanelInitialized,
  });
}

export function saveWorkspaceBubbleState(
  workspaceFolderPath: string | undefined,
  state: {
    bubbleLayout: Record<string, BubblePlacement>;
    implicitMatchesEnabled: boolean;
    highMissAutoReplaceEnabled: boolean;
    bubblePanelInitialized?: boolean;
  },
): boolean {
  const changes: Record<string, unknown> = {
    bubbleLayout: { ...state.bubbleLayout },
    implicitMatchesEnabled: state.implicitMatchesEnabled,
    highMissAutoReplaceEnabled: state.highMissAutoReplaceEnabled,
  };
  if (state.bubblePanelInitialized !== undefined) {
    changes.bubblePanelInitialized = state.bubblePanelInitialized;
  }
  return updateWorkspaceConfig(workspaceFolderPath, changes);
}

export function saveWorkspaceAliasState(
  workspaceFolderPath: string | undefined,
  aliasDefaults: Record<string, string>,
  pinnedAliases: readonly string[],
): boolean {
  return updateWorkspaceConfig(workspaceFolderPath, {
    aliasDefaults: { ...aliasDefaults },
    pinnedAliases: [...pinnedAliases],
  });
}
