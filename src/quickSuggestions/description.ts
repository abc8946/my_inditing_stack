/** Final-kernel description query: pure parsing and injectable character evidence. */

export type CanonicalStructure = "a" | "s" | "d" | "f" | "g" | "h" | "j" | "k";
export type StrokeBand = "z" | "x" | "c";
export interface PositionConstraints {
  /** 1–5; undefined means wildcard. */
  tone?: number;
  structure?: CanonicalStructure;
  strokeBand?: StrokeBand;
}
export interface ParsedToken {
  channel: "tone" | "structure" | "stroke";
  value: number | CanonicalStructure | StrokeBand;
  skipped: number;
  position: number;
  raw: string;
}
export type DescriptionParseResult =
  | { ok: true; constraints: PositionConstraints[]; tokens: ParsedToken[] }
  | { ok: false; code: "bad-length" | "unknown-symbol" | "dangling-skip" | "exceeds-length" | "invalid-macro"; index: number; message: string };

const BASE_STRUCTURE: Record<string, CanonicalStructure> = { a: "a", s: "s", d: "d", f: "f", g: "g", h: "h", j: "j", k: "k" };
const MACRO: Record<string, CanonicalStructure> = { ap: "j", fp: "g", sp: "k" };
const TONE_KEYS: Record<string, number> = { v: 1, b: 2, n: 3, m: 4 };
const BASE_NAME: Record<CanonicalStructure, string> = { a: "左右", s: "上下", d: "独体", f: "半包围", g: "全包围", h: "品字", j: "左中右", k: "上中下" };
export function structureName(code: CanonicalStructure): string { return BASE_NAME[code]; }
/** Bottom-row thresholds confirmed for v1: z 1–5, x 6–9, c >= 10. */
export function strokeBandOf(strokes: number): StrokeBand | undefined {
  if (!Number.isInteger(strokes) || strokes <= 0) return undefined;
  return strokes <= 5 ? "z" : strokes <= 9 ? "x" : "c";
}

/**
 * Parse appended description code for exactly `charCount` character positions.
 * Every channel has its own cursor. A '-' prefix skips that many positions in
 * the channel of the value it is attached to. Immediate left-to-right binding:
 * 'p' is recognized only as part of adjacent ap/fp/sp.
 */
export function parseDescription(code: string, charCount: number): DescriptionParseResult {
  if (!Number.isInteger(charCount) || charCount < 1) return { ok: false, code: "bad-length", index: 0, message: "字数必须是正整数" };
  const constraints: PositionConstraints[] = Array.from({ length: charCount }, () => ({}));
  const tokens: ParsedToken[] = [];
  const next: Record<ParsedToken["channel"], number> = { tone: 0, structure: 0, stroke: 0 };
  let at = 0;
  while (at < code.length) {
    const start = at;
    let skipped = 0;
    while (code[at] === "-") { skipped++; at++; }
    if (at >= code.length) return { ok: false, code: "dangling-skip", index: start, message: "跳位符 - 必须紧贴右侧有效符号" };
    const ch = code[at]!;
    let channel: ParsedToken["channel"];
    let value: ParsedToken["value"];
    if (ch in TONE_KEYS) { channel = "tone"; value = TONE_KEYS[ch]!; at++; }
    else if ("zxc".includes(ch)) { channel = "stroke"; value = ch as StrokeBand; at++; }
    else if (ch in BASE_STRUCTURE) {
      channel = "structure"; value = BASE_STRUCTURE[ch]!;
      // p is a macro suffix only for the defined enhanced forms.
      if (code[at + 1] === "p") {
        const macro = code.slice(at, at + 2);
        if (!(macro in MACRO)) return { ok: false, code: "invalid-macro", index: at, message: `${macro} 不是已定义的增强结构宏` };
        value = MACRO[macro]!; at += 2;
      } else at++;
    } else return { ok: false, code: "unknown-symbol", index: at, message: `未知描述符号：${ch}` };
    if (code[at] === "p") return { ok: false, code: "invalid-macro", index: at, message: "p 只能作为 ap/fp/sp 的紧邻后缀" };
    const position = next[channel] + skipped;
    if (position >= charCount) return { ok: false, code: "exceeds-length", index: start, message: `第 ${position + 1} 个字位超出本次字数 ${charCount}` };
    const target = constraints[position]!;
    if (channel === "tone") target.tone = value as number;
    else if (channel === "structure") target.structure = value as CanonicalStructure;
    else target.strokeBand = value as StrokeBand;
    next[channel] = position + 1;
    tokens.push({ channel, value, skipped, position, raw: code.slice(start, at) });
  }
  return { ok: true, constraints, tokens };
}

/** Injectable evidence; no structure/IDS dataset is bundled in this kernel stage. */
export interface CharacterFeatures {
  /** All acceptable canonical structure values (normally one; variants may coexist). */
  structures?: readonly CanonicalStructure[];
  /** Experimental/variant toned readings. Each entry is a per-character tone. */
  tones?: readonly number[];
  subordinateStrokes?: number;
}
export interface CharacterEvidenceProvider { features(char: string): CharacterFeatures | undefined; }

/** Minimal fixture provider used by tests and early integrations. */
export class MapCharacterEvidenceProvider implements CharacterEvidenceProvider {
  constructor(private readonly map: ReadonlyMap<string, CharacterFeatures> | Record<string, CharacterFeatures>) {}
  features(char: string): CharacterFeatures | undefined { return this.map instanceof Map ? this.map.get(char) : (this.map as Record<string, CharacterFeatures>)[char]; }
}

export interface ConstraintEvaluation {
  matched: boolean;
  /** Names of constraints that could not be verified because evidence was absent. */
  unknown: Array<"tone" | "structure" | "strokeBand">;
  mismatch: Array<"tone" | "structure" | "strokeBand">;
}
export function evaluateWordConstraints(entry: { text: string; tones?: readonly number[] }, constraints: readonly PositionConstraints[], provider?: CharacterEvidenceProvider): ConstraintEvaluation {
  const chars = Array.from(entry.text);
  const result: ConstraintEvaluation = { matched: true, unknown: [], mismatch: [] };
  if (chars.length !== constraints.length) { result.matched = false; return result; }
  for (let i = 0; i < constraints.length; i++) {
    const wanted = constraints[i]!; const char = chars[i]!; const feature = provider?.features(char);
    if (wanted.tone !== undefined) {
      const tones = new Set<number>();
      if (entry.tones?.[i] !== undefined) tones.add(entry.tones[i]!);
      for (const tone of feature?.tones ?? []) tones.add(tone);
      if (tones.size === 0) result.unknown.push("tone");
      else if (!tones.has(wanted.tone)) result.mismatch.push("tone");
    }
    if (wanted.structure !== undefined) {
      if (!feature?.structures || feature.structures.length === 0) result.unknown.push("structure");
      else if (!feature.structures.includes(wanted.structure)) result.mismatch.push("structure");
    }
    if (wanted.strokeBand !== undefined) {
      const band = feature?.subordinateStrokes !== undefined ? strokeBandOf(feature.subordinateStrokes) : undefined;
      if (band === undefined) result.unknown.push("strokeBand");
      else if (band !== wanted.strokeBand) result.mismatch.push("strokeBand");
    }
  }
  result.matched = result.unknown.length === 0 && result.mismatch.length === 0;
  return result;
}

/** Filter only when every requested constraint is positively verified; unknowns never count as matches. */
export function filterEntriesByDescription<T extends { text: string; tones?: readonly number[] }>(entries: readonly T[], constraints: readonly PositionConstraints[], provider?: CharacterEvidenceProvider): { matched: T[]; evaluations: Array<{ entry: T; evaluation: ConstraintEvaluation }> } {
  const evaluations = entries.map((entry) => ({ entry, evaluation: evaluateWordConstraints(entry, constraints, provider) }));
  return { matched: evaluations.filter((item) => item.evaluation.matched).map((item) => item.entry), evaluations };
}
