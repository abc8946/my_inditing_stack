import {
  countOccurrences,
  normalizeTextLines,
  scoreCandidate,
  type ScoreBreakdown,
  type ShortShadow,
  type TargetEvidence,
} from "./model";

export interface RecoveryAnchor {
  kind: "track" | "correct";
  baselineText: string;
  baselineLine: number;
  shadow: ShortShadow;
  indexValue?: string;
}

export interface RecoveryCandidate {
  /** 1-based current document line. */
  line: number;
  column?: number;
  text: string;
  evidence: TargetEvidence;
  contextMatched: number;
  contextSaved: number;
  score: ScoreBreakdown;
}

/** Greedy order-preserving count of saved lines in a neighboring line region. */
function orderedMatches(saved: string[], region: string[]): number {
  let cursor = 0;
  let matched = 0;
  for (const line of saved) {
    while (cursor < region.length) {
      if (region[cursor] === line) { matched++; cursor++; break; }
      cursor++;
    }
  }
  return matched;
}

/**
 * Search the current clean document for candidates using the saved short
 * shadow. Evidence sources are never combined across different lines.
 * This is a conservative local-content layer; a caller may prepend Git exact
 * mappings or bookmark hints, then resolve ties across the full candidate set.
 */
export function recoverByShortShadow(anchor: RecoveryAnchor, currentText: string): RecoveryCandidate[] {
  const saved = anchor.shadow;
  const targetText = saved.target.text;
  const beforeTexts = saved.before.map((line) => line.text);
  const afterTexts = saved.after.map((line) => line.text);
  const contextSaved = beforeTexts.length + afterTexts.length;
  const needle = anchor.kind === "track" ? anchor.indexValue ?? "" : "";
  const baselineIndexCount = needle ? countOccurrences(targetText, needle) : 0;
  const lines = normalizeTextLines(currentText);
  const results: RecoveryCandidate[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let evidence: TargetEvidence = "none";
    const exact = line === targetText;
    if (exact) evidence = "exact";
    else if (targetText.length > 0 && line.startsWith(targetText) && line.length > targetText.length) evidence = "append";
    else if (needle) {
      const currentCount = countOccurrences(line, needle);
      if (baselineIndexCount > 0 && currentCount === baselineIndexCount) evidence = "rewrite-index-preserved";
      else if (currentCount > 0) evidence = "partial-index";
    }
    // Ignore completely unrelated lines. Every surviving candidate has some
    // target/role evidence; context-only gaps are represented separately.
    if (evidence === "none") continue;
    const beforeRegion = lines.slice(Math.max(0, i - 8), i);
    const afterRegion = lines.slice(i + 1, i + 9);
    const contextMatched = orderedMatches(beforeTexts, beforeRegion) + orderedMatches(afterTexts, afterRegion);
    let score = scoreCandidate({
      contextSaved,
      contextMatched,
      target: evidence,
      rT: saved.rT,
      rI: saved.rI,
    });
    // A non-append holder with matching local context may be the original
    // rewritten target, not an unrelated external holder. Give it the higher
    // role only when at least one saved context line corroborates this line.
    if (evidence === "rewrite-index-preserved" && contextMatched === 0) {
      score = scoreCandidate({ contextSaved, contextMatched, target: "external-index-holder", rT: saved.rT, rI: saved.rI });
      results.push({ line: i + 1, text: line, evidence: "external-index-holder", contextMatched, contextSaved, score });
      continue;
    }
    if (evidence === "partial-index") {
      score = scoreCandidate({ contextSaved, contextMatched, target: "partial-index", rT: saved.rT, rI: saved.rI });
    }
    results.push({ line: i + 1, text: line, evidence, contextMatched, contextSaved, score });
  }
  if (results.length === 0) return results;

  // Equal top-evidence candidates are intrinsically ambiguous. Do not pick a
  // random winner. Context score includes both target and neighboring lines.
  const strength = (candidate: RecoveryCandidate) => candidate.score.final;
  const top = Math.max(...results.map(strength));
  const tied = results.filter((candidate) => strength(candidate) === top);
  if (tied.length > 1 && top >= 20) {
    return results.map((candidate) => {
      if (strength(candidate) !== top) return candidate;
      return {
        ...candidate,
        score: scoreCandidate({
          contextSaved,
          contextMatched: candidate.contextMatched,
          target: candidate.evidence,
          rT: saved.rT,
          rI: saved.rI,
          ambiguous: true,
        }),
      };
    }).sort((a, b) => b.score.final - a.score.final || a.line - b.line);
  }
  return results.sort((a, b) => b.score.final - a.score.final || a.line - b.line);
}
