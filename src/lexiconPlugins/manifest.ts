/** Versioned contract between bundled lexicon archives and the extension. */
export type BuiltinLexiconPack = {
  schema: 1;
  id: string;
  title: string;
  kind: "general-lexicon";
  version: string;
  upstream: string;
  commit: string;
  archive: string;
  archiveBytes: number;
  archiveSha256: string;
  license: string;
  bundled: true;
  enabledByDefault: false;
  adapter: "rime-ice-v1";
  sourceUnmodified: boolean;
  runtimeBoundary: string;
};

export type PluginPreference = { enabled: boolean };
export type PluginPreferences = Record<string, PluginPreference>;

function safeId(value: unknown): value is string { return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value); }

/** Reject malformed or unsafe manifests before touching an archive on disk. */
export function parseBuiltinLexiconPack(input: unknown): BuiltinLexiconPack | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const p = input as Partial<BuiltinLexiconPack>;
  if (p.schema !== 1 || !safeId(p.id) || typeof p.title !== "string" || p.title.length === 0 || p.title.length > 100) return undefined;
  if (p.kind !== "general-lexicon" || p.adapter !== "rime-ice-v1" || p.bundled !== true || p.enabledByDefault !== false || p.sourceUnmodified !== true) return undefined;
  if (typeof p.version !== "string" || p.version.length === 0 || typeof p.upstream !== "string" || !p.upstream.startsWith("https://github.com/")) return undefined;
  if (typeof p.commit !== "string" || !/^[0-9a-f]{40}$/.test(p.commit)) return undefined;
  if (typeof p.archive !== "string" || !/^[a-z0-9._-]+\.tar\.gz$/.test(p.archive) || p.archive.includes("..")) return undefined;
  if (!Number.isSafeInteger(p.archiveBytes) || p.archiveBytes! <= 0 || typeof p.archiveSha256 !== "string" || !/^[0-9a-f]{64}$/i.test(p.archiveSha256)) return undefined;
  if (typeof p.license !== "string" || p.license.length === 0 || typeof p.runtimeBoundary !== "string" || p.runtimeBoundary.length === 0) return undefined;
  return p as BuiltinLexiconPack;
}

/** Missing means disabled. Unknown plugin ids are ignored; values are normalized to booleans. */
export function normalizePluginPreferences(input: unknown): PluginPreferences {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  const output: PluginPreferences = {};
  for (const [id, value] of Object.entries(input as Record<string, unknown>)) {
    if (!safeId(id) || typeof value !== "object" || value === null) continue;
    output[id] = { enabled: (value as { enabled?: unknown }).enabled === true };
  }
  return output;
}

/** Pure contribution gate. The only value that lets a plugin join analysis is explicit enabled=true. */
export function pluginEnabled(preferences: PluginPreferences, id: string): boolean {
  return preferences[id]?.enabled === true;
}
