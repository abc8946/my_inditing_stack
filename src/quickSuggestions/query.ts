import type { QuickSuggestion } from "./store";
import { deriveExperimentalTones, type RimeLexicon, type RimeLexiconEntry } from "./rimeLexicon";
import { filterEntriesByDescription, type CharacterEvidenceProvider, type PositionConstraints } from "./description";

export interface CapturedSuggestionCandidate {
  kind: "captured";
  target: string;
  entry: QuickSuggestion;
  /** Experimental display-only tones for the captured target (never filters user data). */
  tones?: number[];
}
export interface LexiconSuggestionCandidate {
  kind: "lexicon";
  target: string;
  entry: RimeLexiconEntry;
}
export type QuickSuggestionCandidate = CapturedSuggestionCandidate | LexiconSuggestionCandidate;

function normalizeRaw(raw: string): string {
  return raw.trim().toLowerCase().replace(/[üÜ]/g, "v").replace(/['\s]/g, "");
}

/**
 * Runtime quick-suggestion ranking: enabled captured bubbles first in their
 * explicit row/x order, then strict Rime exact-pinyin words without duplicating
 * targets already provided by captured data.
 */
export function queryQuickSuggestions(
  raw: string,
  captured: readonly QuickSuggestion[],
  lexicon: RimeLexicon | null | undefined,
  options: { tones?: readonly (number | undefined)[]; limit?: number; constraints?: readonly PositionConstraints[]; evidence?: CharacterEvidenceProvider } = {},
): QuickSuggestionCandidate[] {
  const key = normalizeRaw(raw);
  if (!key) return [];
  const limit = Math.max(1, options.limit ?? 30);
  const seen = new Set<string>();
  const result: QuickSuggestionCandidate[] = [];
  const capturedMatches = captured
    .filter((entry) => entry.enabled && entry.triggers.some((trigger) => normalizeRaw(trigger) === key))
    .sort((left, right) => left.row - right.row || left.x - right.x || right.count - left.count || left.createdAt - right.createdAt);
  for (const entry of capturedMatches) {
    if (seen.has(entry.target)) continue;
    seen.add(entry.target);
    result.push({ kind: "captured", target: entry.target, entry, tones: deriveExperimentalTones(entry.target) });
  }
  if (lexicon) {
    const exact = lexicon.lookup(key, 500);
    const described = options.constraints
      ? filterEntriesByDescription(exact, options.constraints, options.evidence).matched
      : exact;
    for (const entry of described) {
      if (options.tones && !lexicon.matchesTonePattern(entry, options.tones)) continue;
      if (seen.has(entry.text)) continue;
      seen.add(entry.text);
      result.push({ kind: "lexicon", target: entry.text, entry });
      if (result.length >= limit) break;
    }
  }
  return result.slice(0, limit);
}
