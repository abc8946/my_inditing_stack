import * as fs from "node:fs";
import * as path from "node:path";
import type { UiProfile } from "./workspaceUiConfig";
import type { VoiceNumberMode } from "../kernel/voiceNumbers";
import type { VoicePunctuationMode } from "../kernel/voiceClosure";
import { normalizePluginPreferences, type PluginPreferences } from "../lexiconPlugins/manifest";

/** Personal input ergonomics shared by every workspace. Project vocabulary never belongs here. */
export interface GlobalPreferences {
  schema: 1;
  profile: UiProfile;
  editMode: "character" | "token";
  errorMode: "normal" | "high";
  backspaceSuite: "character" | "token-boundary";
  deletionFollowsMovement: boolean;
  voice: { enabled: boolean; punctuation: VoicePunctuationMode; numbers: VoiceNumberMode };
  quickSuggest: { captureEnabled: boolean | null };
  /** One-time import markers for Webview localStorage values from versions <= 0.10.2. */
  legacy: { voiceImported: boolean; captureImported: boolean };
  /** Optional bundled lexicon plugins. Absent means disabled. */
  lexiconPlugins: PluginPreferences;
}
export const DEFAULT_GLOBAL_PREFERENCES: GlobalPreferences = {
  schema: 1, profile: "novice", editMode: "character", errorMode: "normal", backspaceSuite: "character", deletionFollowsMovement: true,
  voice: { enabled: false, punctuation: "keep", numbers: "keep" }, quickSuggest: { captureEnabled: null },
  legacy: { voiceImported: false, captureImported: false },
  lexiconPlugins: {},
};
export function normalizeGlobalPreferences(input: unknown): GlobalPreferences {
  const d = DEFAULT_GLOBAL_PREFERENCES;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ...d, voice: { ...d.voice }, quickSuggest: { ...d.quickSuggest } };
  const raw = input as Partial<GlobalPreferences>;
  const voice = (raw.voice ?? {}) as Partial<GlobalPreferences["voice"]>;
  const quick = (raw.quickSuggest ?? {}) as Partial<GlobalPreferences["quickSuggest"]>;
  const legacy = (raw.legacy ?? {}) as Partial<GlobalPreferences["legacy"]>;
  return {
    schema: 1,
    profile: raw.profile === "novice" || raw.profile === "novice-full" || raw.profile === "advanced" ? raw.profile : d.profile,
    editMode: raw.editMode === "token" ? "token" : "character",
    errorMode: raw.errorMode === "high" ? "high" : "normal",
    backspaceSuite: raw.backspaceSuite === "token-boundary" ? "token-boundary" : "character",
    deletionFollowsMovement: raw.deletionFollowsMovement !== false,
    voice: { enabled: voice.enabled === true, punctuation: voice.punctuation === "clear" ? "clear" : "keep", numbers: voice.numbers === "chinese" ? "chinese" : "keep" },
    quickSuggest: { captureEnabled: typeof quick.captureEnabled === "boolean" ? quick.captureEnabled : null },
    legacy: { voiceImported: legacy.voiceImported === true, captureImported: legacy.captureImported === true },
    lexiconPlugins: normalizePluginPreferences(raw.lexiconPlugins),
  };
}
/** Atomic global JSON store; a missing file starts with conservative defaults. */
export class GlobalPreferencesStore {
  private state: GlobalPreferences;
  constructor(readonly filePath: string) { this.state = this.load(); }
  snapshot(): GlobalPreferences { return normalizeGlobalPreferences(this.state); }
  private load(): GlobalPreferences {
    try { return normalizeGlobalPreferences(JSON.parse(fs.readFileSync(this.filePath, "utf8"))); } catch { return normalizeGlobalPreferences(null); }
  }
  save(next: unknown): GlobalPreferences {
    this.state = normalizeGlobalPreferences(next);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    try { fs.renameSync(temp, this.filePath); } catch { fs.writeFileSync(this.filePath, `${JSON.stringify(this.state, null, 2)}\n`, "utf8"); try { fs.unlinkSync(temp); } catch { /* best effort */ } }
    return this.snapshot();
  }
}
