import * as fs from "node:fs";
import * as path from "node:path";
import { parseBuiltinLexiconPack, pluginEnabled, type BuiltinLexiconPack, type PluginPreferences } from "../lexiconPlugins/manifest";

export type BundledLexiconPlugin = { manifest: BuiltinLexiconPack; enabled: boolean; archivePath: string; archivePresent: boolean };

/** Reads metadata only. Archives are never extracted or loaded by this catalog function. */
export function loadBundledLexiconPlugins(root: string, preferences: PluginPreferences): BundledLexiconPlugin[] {
  if (!fs.existsSync(root)) return [];
  const result: BundledLexiconPlugin[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    try {
      const manifest = parseBuiltinLexiconPack(JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8")));
      if (!manifest) continue;
      const archivePath = path.join(dir, manifest.archive);
      // Keep default-disabled archives completely unopened. Even stat is metadata only.
      result.push({ manifest, enabled: pluginEnabled(preferences, manifest.id), archivePath, archivePresent: fs.existsSync(archivePath) });
    } catch { /* malformed optional plugin must not break the extension */ }
  }
  return result.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
}
