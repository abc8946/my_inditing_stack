import { describe, expect, it } from "vitest";
import { normalizePluginPreferences, parseBuiltinLexiconPack, pluginEnabled } from "../src/lexiconPlugins/manifest";

const valid = {
  schema: 1, id: "rime-ice", title: "雾凇拼音", kind: "general-lexicon", version: "pinned-1b6b7d8", upstream: "https://github.com/iDvel/rime-ice", commit: "1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9", archive: "upstream.tar.gz", archiveBytes: 123, archiveSha256: "a".repeat(64), license: "GPL-3.0", bundled: true, enabledByDefault: false, adapter: "rime-ice-v1", sourceUnmodified: true, runtimeBoundary: "Host reads text tables only; no Lua execution.",
} as const;

describe("bundled optional lexicon plugin contract", () => {
  it("accepts a pinned, bundled, unmodified and default-disabled plugin", () => {
    expect(parseBuiltinLexiconPack(valid)).toEqual(valid);
  });
  it("rejects unpinned, default-enabled, modified or path-escaping manifests", () => {
    for (const patch of [{ commit: "master" }, { enabledByDefault: true }, { sourceUnmodified: false }, { archive: "../upstream.tar.gz" }, { archiveSha256: "abc" }, { bundled: false }, { license: "" }]) expect(parseBuiltinLexiconPack({ ...valid, ...patch })).toBeUndefined();
    expect(parseBuiltinLexiconPack(null)).toBeUndefined();
  });
  it("defaults to disabled and requires explicit true to enter analysis", () => {
    expect(pluginEnabled({}, "rime-ice")).toBe(false);
    expect(pluginEnabled(normalizePluginPreferences({ "rime-ice": { enabled: "yes" } }), "rime-ice")).toBe(false);
    expect(pluginEnabled(normalizePluginPreferences({ "rime-ice": { enabled: true } }), "rime-ice")).toBe(true);
    expect(normalizePluginPreferences({ "../bad": { enabled: true }, ok: { enabled: false } })).toEqual({ ok: { enabled: false } });
    expect(normalizePluginPreferences("bad")).toEqual({});
  });
});
