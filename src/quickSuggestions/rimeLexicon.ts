import { pinyin } from "pinyin-pro";

/** Experimental read-only adapter for Rime `*.dict.yaml` word tables. */
export interface RimeLexiconEntry {
  text: string;
  syllables: string[];
  tones: number[];
  key: string;
  weight: number;
}

export interface RimeParseReport {
  entries: RimeLexiconEntry[];
  rows: number;
  skipped: number;
  duplicates: number;
}

export interface CompactRimePayload {
  version: 1;
  source: { repository: string; license: string; rawSha256: string; upstreamCommit: string };
  fields: ["text", "syllables", "weight", "tones"];
  entries: Array<[string, string, number, string]>;
}

export function decodeCompactRimePayload(payload: unknown): RimeLexiconEntry[] {
  if (!payload || typeof payload !== "object") throw new Error("invalid Rime lexicon payload");
  const value = payload as Partial<CompactRimePayload>;
  if (value.version !== 1 || !Array.isArray(value.entries)) throw new Error("unsupported Rime lexicon payload version");
  const entries: RimeLexiconEntry[] = [];
  for (const row of value.entries) {
    if (!Array.isArray(row) || row.length !== 4) continue;
    const [text, code, weight, tones] = row;
    if (typeof text !== "string" || typeof code !== "string" || typeof weight !== "number" || typeof tones !== "string") continue;
    const syllables = code.split(/\s+/).filter(Boolean);
    if (!HAN_WORD.test(text) || syllables.length !== Array.from(text).length) continue;
    entries.push({ text, syllables, tones: Array.from(tones, (digit) => Number(digit)), key: syllables.join(""), weight });
  }
  return entries;
}

const HAN_WORD = /^\p{Script=Han}+$/u;
function normSyllable(raw: string): string {
  return raw.trim().toLowerCase().replace(/ü/g, "v").replace(/[1-5]/g, "");
}

/** pinyin-pro numeric tones give one deterministic experimental reading; it is not a complete polyphone dictionary. */
export function deriveExperimentalTones(text: string): number[] {
  try {
    const raw = pinyin(text, { type: "array", toneType: "num" });
    return raw.map((value) => {
      const match = String(value).match(/([0-5])$/);
      return match ? Number(match[1]) : 0;
    });
  } catch { return []; }
}

/**
 * Parse a Rime dictionary data section (after `...`). Only text\tpinyin[\tweight]
 * rows are accepted for the first experiment. No external YAML dependency is
 * needed because the data rows are tab-separated and comments begin with '#'.
 */
export function parseRimeDictionary(yamlText: string): RimeParseReport {
  const entries: RimeLexiconEntry[] = [];
  const seen = new Set<string>();
  let inData = false;
  let rows = 0;
  let skipped = 0;
  let duplicates = 0;
  for (const rawLine of yamlText.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!inData) {
      if (line === "...") inData = true;
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    rows++;
    const columns = line.split("\t");
    const text = columns[0]?.trim() ?? "";
    const code = columns[1]?.trim() ?? "";
    if (!HAN_WORD.test(text) || code.length === 0) { skipped++; continue; }
    const syllables = code.split(/\s+/).map(normSyllable);
    if (syllables.some((part) => !/^[a-zv]+$/.test(part)) || syllables.length !== Array.from(text).length) { skipped++; continue; }
    const weight = Number(columns[2] ?? 0);
    const key = syllables.join("");
    const identity = `${text}\u0000${key}`;
    if (seen.has(identity)) { duplicates++; continue; }
    seen.add(identity);
    entries.push({ text, syllables, tones: deriveExperimentalTones(text), key, weight: Number.isFinite(weight) ? weight : 0 });
  }
  return { entries, rows, skipped, duplicates };
}

/** Exact Latin-string → lexical word lookup. No fuzzy homophone expansion yet. */
export class RimeLexicon {
  private readonly index = new Map<string, RimeLexiconEntry[]>();
  readonly size: number;
  constructor(entries: readonly RimeLexiconEntry[]) {
    this.size = entries.length;
    for (const entry of entries) {
      const bucket = this.index.get(entry.key) ?? [];
      bucket.push(entry);
      this.index.set(entry.key, bucket);
    }
    for (const bucket of this.index.values()) bucket.sort((a, b) => b.weight - a.weight || b.text.length - a.text.length || a.text.localeCompare(b.text, "zh-CN"));
  }
  static fromYaml(yamlText: string): RimeLexicon { return new RimeLexicon(parseRimeDictionary(yamlText).entries); }
  normalizeQuery(raw: string): string { return raw.trim().toLowerCase().replace(/[üÜ]/g, "v").replace(/['\s]/g, ""); }
  lookup(raw: string, limit = 50): RimeLexiconEntry[] { return (this.index.get(this.normalizeQuery(raw)) ?? []).slice(0, limit); }
  /** Optional tone pattern: 0 or undefined means wildcard; e.g. [4,1]. */
  matchesTonePattern(entry: RimeLexiconEntry, pattern: readonly (number | undefined)[]): boolean {
    return pattern.every((wanted, i) => wanted === undefined || wanted === 0 || entry.tones[i] === wanted);
  }
}
