import { describe, expect, it } from "vitest";
import { DEFAULT_GLOBAL_PREFERENCES, normalizeGlobalPreferences } from "../src/extension/globalPreferences";

describe("global personal preferences", () => {
  it("starts conservative when no global file exists", () => {
    expect(normalizeGlobalPreferences(null)).toEqual(DEFAULT_GLOBAL_PREFERENCES);
    expect(normalizeGlobalPreferences(null).quickSuggest.captureEnabled).toBeNull();
    expect(normalizeGlobalPreferences(null).voice.enabled).toBe(false);
  });
  it("keeps valid ergonomic settings across workspaces", () => {
    const value = normalizeGlobalPreferences({ profile: "advanced", editMode: "token", errorMode: "high", backspaceSuite: "token-boundary", deletionFollowsMovement: false, voice: { enabled: true, punctuation: "clear", numbers: "chinese" }, quickSuggest: { captureEnabled: true } });
    expect(value).toMatchObject({ profile: "advanced", editMode: "token", errorMode: "high", backspaceSuite: "token-boundary", deletionFollowsMovement: false, voice: { enabled: true, punctuation: "clear", numbers: "chinese" }, quickSuggest: { captureEnabled: true } });
  });
  it("sanitizes unknown values without throwing", () => {
    expect(normalizeGlobalPreferences({ profile: "bad", voice: "bad", quickSuggest: { captureEnabled: "yes" } })).toEqual(DEFAULT_GLOBAL_PREFERENCES);
  });
  it("remembers one-time legacy localStorage imports and preserves migrated values", () => {
    const value = normalizeGlobalPreferences({ voice: { enabled: true, punctuation: "clear", numbers: "keep" }, quickSuggest: { captureEnabled: false }, legacy: { voiceImported: true, captureImported: true } });
    expect(value.legacy).toEqual({ voiceImported: true, captureImported: true });
    expect(normalizeGlobalPreferences(value)).toEqual(value);
    expect(DEFAULT_GLOBAL_PREFERENCES.legacy).toEqual({ voiceImported: false, captureImported: false });
  });
});
