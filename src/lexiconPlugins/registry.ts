import { pluginEnabled, type PluginPreferences } from "./manifest";

export type LexiconCandidate = { text: string; source: string; weight?: number; pinyin?: readonly string[] };
export interface LexiconQuery { rawLatin: string; toneConstraints?: readonly (number | undefined)[]; descriptionCode?: string; limit?: number; signal?: AbortSignal }
export interface LexiconProvider {
  readonly id: string;
  /** Adapters must load their archive/index lazily here, not in the constructor. */
  query(input: LexiconQuery): Promise<readonly LexiconCandidate[]>;
  dispose?(): void;
}

/**
 * Only explicitly enabled providers are called. Disabled plugins are never
 * loaded or queried; failure in one optional contribution is isolated.
 */
export class LexiconPluginRegistry {
  private readonly providers = new Map<string, LexiconProvider>();
  private readonly lastErrors = new Map<string, string>();
  constructor(private readonly preferences: () => PluginPreferences) {}
  register(provider: LexiconProvider): void { this.providers.set(provider.id, provider); }
  unregister(id: string): void { this.providers.get(id)?.dispose?.(); this.providers.delete(id); this.lastErrors.delete(id); }
  enabledIds(): string[] { const p = this.preferences(); return [...this.providers.keys()].filter((id) => pluginEnabled(p, id)); }
  errorFor(id: string): string | undefined { return this.lastErrors.get(id); }
  async query(input: LexiconQuery): Promise<LexiconCandidate[]> {
    const prefs = this.preferences();
    const enabled = [...this.providers.values()].filter((p) => pluginEnabled(prefs, p.id));
    const settled = await Promise.allSettled(enabled.map(async (provider) => {
      if (input.signal?.aborted) return [];
      const items = await provider.query(input);
      return items.filter((item) => item.source === provider.id);
    }));
    const output: LexiconCandidate[] = [];
    settled.forEach((result, i) => {
      const id = enabled[i]!.id;
      if (result.status === "fulfilled") { this.lastErrors.delete(id); output.push(...result.value); }
      else { this.lastErrors.set(id, result.reason instanceof Error ? result.reason.message : String(result.reason)); }
    });
    if (input.signal?.aborted) return [];
    const seen = new Set<string>();
    return output.filter((item) => { if (seen.has(item.text)) return false; seen.add(item.text); return true; }).slice(0, Math.max(0, input.limit ?? 20));
  }
  dispose(): void { for (const p of this.providers.values()) p.dispose?.(); this.providers.clear(); }
}
