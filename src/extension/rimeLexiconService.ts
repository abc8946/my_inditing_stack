import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decodeCompactRimePayload, RimeLexicon } from "../quickSuggestions/rimeLexicon";
import { queryQuickSuggestions, type QuickSuggestionCandidate } from "../quickSuggestions/query";
import type { QuickSuggestion } from "../quickSuggestions/store";

/** Lazily loaded runtime view of the build-time compressed Rime experiment. */
export class RimeLexiconService {
  private lexicon: RimeLexicon | null = null;
  private loadError: string | null = null;
  private loaded = false;
  constructor(readonly indexPath: string) {}
  load(): RimeLexicon | null {
    if (this.loaded) return this.lexicon;
    this.loaded = true;
    try {
      if (!existsSync(this.indexPath)) { this.loadError = "experimental Rime index is missing"; return null; }
      const parsed: unknown = JSON.parse(gunzipSync(readFileSync(this.indexPath)).toString("utf8"));
      this.lexicon = new RimeLexicon(decodeCompactRimePayload(parsed));
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String(error);
      this.lexicon = null;
    }
    return this.lexicon;
  }
  status(): { loaded: boolean; entries: number; error: string | null } { const lexicon = this.load(); return { loaded: lexicon !== null, entries: lexicon?.size ?? 0, error: this.loadError }; }
  query(raw: string, captured: readonly QuickSuggestion[], tones?: readonly (number | undefined)[], limit = 30): QuickSuggestionCandidate[] {
    return queryQuickSuggestions(raw, captured, this.load(), { ...(tones ? { tones } : {}), limit });
  }
}
