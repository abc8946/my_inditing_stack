/** Pure tracking evidence, shadow capture, and dynamic correction naming. */

export type TrackingState = 1 | 2 | 3 | 4;

export type TargetEvidence =
  | "exact"
  | "append"
  | "rewrite-index-preserved"
  | "external-index-holder"
  | "partial-index"
  | "none";

export interface ShadowLine {
  text: string;
  fingerprint: string;
}

export interface ShortShadow {
  target: ShadowLine;
  /** Existing lines above the target, nearest last, at most four. */
  before: ShadowLine[];
  /** Existing lines below the target, nearest first, at most four. */
  after: ShadowLine[];
  /** Number of actually stored context lines (not including the target). */
  contextCount: number;
  /** Identical-to-target occurrences among saved context lines + target. */
  rT: number;
  /** Tracked index occurrences in the saved lines + target. */
  rI: number;
}

/** Small stable non-cryptographic content fingerprint (UTF-16 code units). */
export function lineFingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 0x01000193) >>> 0;
    b = Math.imul(b ^ ch, 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}-${text.length}`;
}

export function normalizeTextLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/);
  // A terminating EOL ends the last real line; it does not create a phantom
  // extra context line below it (otherwise a trailing newline would make the
  // very next append look like total context loss).
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}

export function makeShadowLine(text: string): ShadowLine {
  return { text, fingerprint: lineFingerprint(text) };
}

export function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let at = 0;
  while ((at = text.indexOf(needle, at)) >= 0) {
    count++;
    at += needle.length;
  }
  return count;
}

/**
 * Capture target plus up to four actually existing lines on either side.
 * Short documents/bottom edges never get invented blank padding.
 */
export function captureShortShadow(
  documentText: string,
  targetLineIndex: number,
  indexValue: string,
): ShortShadow {
  const lines = normalizeTextLines(documentText);
  const safeIndex = Math.max(0, Math.min(targetLineIndex, Math.max(0, lines.length - 1)));
  const targetText = lines[safeIndex] ?? "";
  const before = lines.slice(Math.max(0, safeIndex - 4), safeIndex).map(makeShadowLine);
  const after = lines.slice(safeIndex + 1, safeIndex + 5).map(makeShadowLine);
  const target = makeShadowLine(targetText);
  const all = [...before, target, ...after];
  return {
    target,
    before,
    after,
    contextCount: before.length + after.length,
    rT: lines.slice(Math.max(0, safeIndex - 4), safeIndex + 5).filter((line) => line === targetText).length,
    rI: all.reduce((sum, line) => sum + countOccurrences(line.text, indexValue), 0),
  };
}

export interface CandidateEvidence {
  /** Number of context lines actually stored at creation. Zero = boundary neutral. */
  contextSaved: number;
  /** Saved context fingerprints matched in order around this same candidate. */
  contextMatched: number;
  target: TargetEvidence;
  /** Rows the target drifted relative to recovered context. */
  drift?: number;
  /** Baseline multiplicity: target copies and tracked-index occurrences. */
  rT?: number;
  rI?: number;
  /** Equal/ambiguous candidates remain unresolved. */
  ambiguous?: boolean;
  /** Used only when there is no content evidence at all. */
  coarseLocationHint?: "bookmark" | "large-block";
}

export interface ScoreBreakdown {
  state: TrackingState;
  raw: number;
  final: number;
  contextScore: number;
  roleScore: number;
  driftPenalty: number;
  duplicatePenalty: number;
  duplicateCap: number;
  duplicateLevel: "D0" | "D1T" | "D1I" | "D2" | "D3";
  hardLost: boolean;
  reasons: string[];
}

export function contextScore(contextSaved: number, contextMatched: number): number {
  if (contextSaved <= 0) return 60;
  const matched = Math.max(0, Math.min(contextMatched, contextSaved));
  if (matched <= 0) return 0;
  if (matched === contextSaved) return 60;
  return 25 + (35 * (matched - 1)) / (contextSaved - 1);
}

export function roleScore(evidence: TargetEvidence): number {
  switch (evidence) {
    case "exact":
    case "append":
      return 40;
    case "rewrite-index-preserved":
      return 25;
    case "external-index-holder":
      return 20;
    case "partial-index":
      return 10;
    default:
      return 0;
  }
}

/**
 * Score one candidate location. Values are an ordinal heuristic, not a
 * probability. Only a unique, eligible state-1 result may be auto-maintained.
 */
export function scoreCandidate(evidence: CandidateEvidence): ScoreBreakdown {
  const contextSaved = Math.max(0, evidence.contextSaved);
  const matched = Math.max(0, Math.min(Math.floor(evidence.contextMatched), contextSaved));
  const sctx = contextScore(contextSaved, matched);
  const srole = roleScore(evidence.target);
  const drift = Math.max(0, Math.floor(evidence.drift ?? 0));
  const driftPenalty = Math.min(25, 3 * drift);
  const raw = sctx + srole - driftPenalty;
  const rT = Math.max(1, Math.floor(evidence.rT ?? 1));
  const rI = Math.max(1, Math.floor(evidence.rI ?? 1));
  const reasons: string[] = [];

  const targetOnly = evidence.target !== "external-index-holder" && evidence.target !== "none";
  const hardLost = contextSaved > 0 && matched === 0 && targetOnly;
  if (hardLost) reasons.push("原有上下文完全丢失：目标行证据不能单独自动定位");
  if (evidence.target === "external-index-holder") reasons.push("仅非追加外部索引持有者：上限低于自动等级");

  let level: ScoreBreakdown["duplicateLevel"] = "D0";
  let duplicatePenalty = 0;
  let duplicateCap = 100;
  if (rT > 1 && rI > 1) {
    level = "D2";
    duplicatePenalty = 20;
    duplicateCap = 54;
    reasons.push("基线目标行重复且索引重复");
  } else if (rT > 1) {
    level = "D1T";
    duplicatePenalty = 15;
    duplicateCap = 89;
    reasons.push("基线目标行在上下文中重复：禁止自动");
  } else if (rI > 1) {
    level = "D1I";
    duplicatePenalty = 10;
    duplicateCap = 89;
    reasons.push("基线索引重复：禁止自动，行内位置需确认");
  }
  if (evidence.ambiguous) {
    level = "D3";
    duplicateCap = 54;
    reasons.push("存在不能消歧的等价候选");
  }
  if (evidence.target === "external-index-holder") duplicateCap = Math.min(duplicateCap, 80);

  const clamp = (value: number) => Math.max(0, Math.min(100, value));
  let final = Math.min(clamp(raw - duplicatePenalty), duplicateCap);
  if (hardLost) final = Math.min(final, 19);
  if (rT > 1 || rI > 1 || evidence.target === "external-index-holder") {
    // Repetition and an external holder can never be automatically promoted.
    if (final >= 90) final = 89;
  }
  if (evidence.ambiguous) final = Math.max(20, Math.min(final, 54));

  const hasNoContent = sctx === 0 && srole === 0;
  const weakLocation = hasNoContent && evidence.coarseLocationHint
    ? evidence.coarseLocationHint === "bookmark" ? 25 : 30
    : null;
  if (weakLocation !== null) {
    final = weakLocation;
    reasons.push(evidence.coarseLocationHint === "bookmark" ? "仅书签位置提示" : "长 shadow 仅给出大块位置");
  }

  let state: TrackingState;
  if (weakLocation !== null) state = 3;
  else if (hardLost || final < 20) state = 4;
  else if (evidence.ambiguous) state = 3;
  else if (
    final >= 90 &&
    (evidence.target === "exact" || evidence.target === "append") &&
    rT === 1 && rI === 1 &&
    !evidence.ambiguous
  ) state = 1;
  else if (final >= 55) state = 2;
  else if (final >= 20) state = 3;
  else state = 4;

  return {
    state,
    raw,
    final,
    contextScore: sctx,
    roleScore: srole,
    driftPenalty,
    duplicatePenalty,
    duplicateCap,
    duplicateLevel: level,
    hardLost,
    reasons,
  };
}

const graphemeSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("zh", { granularity: "grapheme" })
  : null;

export function splitGraphemes(text: string): string[] {
  if (!graphemeSegmenter) return Array.from(text);
  return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
}

/**
 * Dynamic label for a correction anchor. Custom names stay fixed. The default
 * includes current line number plus up to 50 graphemes of the directive-free
 * line. Display width ellipsis is a CSS concern, not baked into this value;
 * only exceeding the 50-grapheme source limit appends the truncation ellipsis.
 */
export function correctionLabel(
  lineNumber: number,
  directiveFreeLine: string,
  options: { customName?: string; occurrence?: number; occurrenceCount?: number } = {},
): string {
  if (options.customName !== undefined && options.customName.length > 0) return options.customName;
  const graphemes = splitGraphemes(directiveFreeLine);
  const prefix = graphemes.slice(0, 50).join("");
  const excerpt = graphemes.length > 50 ? `${prefix}…` : prefix;
  const ordinal = (options.occurrenceCount ?? 1) > 1 && (options.occurrence ?? 1) > 0
    ? ` · ${options.occurrence}`
    : "";
  return `第${lineNumber}行 · ${excerpt}${ordinal}`;
}
