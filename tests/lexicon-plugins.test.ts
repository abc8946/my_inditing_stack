import { describe, expect, it } from "vitest";
import { normalizePluginPreferences, parseBuiltinLexiconPack, pluginEnabled } from "../src/lexiconPlugins/manifest";
import { LexiconPluginRegistry } from "../src/lexiconPlugins/registry";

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

describe("optional lexicon contribution isolation", () => {
  it("never loads or queries disabled plugins; enabled plugins contribute and dedupe", async () => {
    let prefs = normalizePluginPreferences({});
    let calls = 0;
    const registry = new LexiconPluginRegistry(() => prefs);
    registry.register({ id: "rime-ice", async query() { calls++; return [{ text: "妊娠", source: "rime-ice", weight: 2 }, { text: "人参", source: "rime-ice", weight: 1 }]; } });
    expect(registry.enabledIds()).toEqual([]);
    expect(await registry.query({ rawLatin: "renshen" })).toEqual([]);
    expect(calls).toBe(0);
    prefs = normalizePluginPreferences({ "rime-ice": { enabled: true } });
    expect(registry.enabledIds()).toEqual(["rime-ice"]);
    expect((await registry.query({ rawLatin: "renshen", limit: 1 })).map((x) => x.text)).toEqual(["妊娠"]);
    expect(calls).toBe(1);
  });
  it("isolates a failed optional plugin and ignores spoofed sources or aborted revisions", async () => {
    let prefs = normalizePluginPreferences({ broken: { enabled: true }, good: { enabled: true } });
    const registry = new LexiconPluginRegistry(() => prefs);
    registry.register({ id: "broken", async query() { throw new Error("bad archive"); } });
    registry.register({ id: "good", async query() { return [{ text: "仁参", source: "good" }, { text: "冒充", source: "broken" }]; } });
    expect((await registry.query({ rawLatin: "renshen" })).map((x) => x.text)).toEqual(["仁参"]);
    expect(registry.errorFor("broken")).toBe("bad archive");
    const abort = new AbortController(); abort.abort();
    expect(await registry.query({ rawLatin: "renshen", signal: abort.signal })).toEqual([]);
    prefs = normalizePluginPreferences({ broken: { enabled: false }, good: { enabled: false } });
    expect(registry.enabledIds()).toEqual([]);
  });
});
