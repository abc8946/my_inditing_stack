import { strokeBandOf, type CanonicalStructure, type CharacterFeatures, type StrokeBand } from "./description";

/** An IDS tree node. Binary/triple operators consume the next 2/3 nodes. */
export type IdsNode = { kind: "atom"; char: string } | { kind: "op"; operator: string; parts: IdsNode[] };
const BINARY = new Set(["⿰", "⿱", "⿴", "⿵", "⿶", "⿷", "⿸", "⿹", "⿺", "⿻"]);
const TRIPLE = new Set(["⿲", "⿳"]);
/** Parse one prefix IDS expression. Empty, truncated, or trailing garbage is rejected. */
export function parseIds(text: string): IdsNode | undefined {
  const chars = Array.from(text.trim());
  let at = 0;
  const guard = { nodes: 0 };
  const parse = (): IdsNode | undefined => {
    if (++guard.nodes > 4096 || at >= chars.length) return undefined;
    const ch = chars[at++]!;
    if (BINARY.has(ch) || TRIPLE.has(ch)) {
      const count = BINARY.has(ch) ? 2 : 3;
      const parts: IdsNode[] = [];
      for (let i = 0; i < count; i++) { const p = parse(); if (!p) return undefined; parts.push(p); }
      return { kind: "op", operator: ch, parts };
    }
    if ("⿀⿁⿂⿃⿄⿅⿆⿇⿈⿉⿊⿋⿌⿍⿎⿏⿐⿑⿒⿓⿔⿕".includes(ch)) return undefined;
    return { kind: "atom", char: ch };
  };
  const root = parse();
  return root && at === chars.length ? root : undefined;
}

/** Open-data inputs only. Multiple IDS variants are retained rather than silently choosing one. */
export interface CharacterSourceResolver {
  ids(char: string): string | readonly string[] | undefined;
  /** Component total strokes from the same pinned open dataset versions (e.g. Unihan/glyph counts). */
  totalStrokes(char: string): number | undefined;
}

export interface StrokeStructureEvidence {
  structures: CanonicalStructure[];
  /** Present only when every reliable decomposition gives the same subordinate stroke total. */
  subordinateStrokes?: number;
  strokeBand?: StrokeBand;
  /** All valid IDS roots seen in source order. */
  decompositions: string[];
  ambiguous: boolean;
  unknown: Array<"structure" | "strokeBand">;
}

function equalNodes(a: IdsNode, b: IdsNode): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "atom" && b.kind === "atom") return a.char === b.char;
  if (a.kind !== "op" || b.kind !== "op") return false;
  return a.operator === b.operator && a.parts.length === b.parts.length && a.parts.every((p, i) => equalNodes(p, b.parts[i]!));
}
/** 品字 is three identical components, e.g. 森=⿱木⿰木木. It is not an IDS operator. */
function isPin(root: IdsNode): boolean {
  if (root.kind !== "op" || root.parts.length !== 2) return false;
  const [top, bottom] = root.parts;
  return top?.kind === "atom" && bottom?.kind === "op" && bottom.operator === "⿰" && bottom.parts.every((p) => equalNodes(p, top));
}
const IDS_TO_STRUCTURE: Record<string, CanonicalStructure> = { "⿰": "a", "⿱": "s", "⿲": "j", "⿳": "k", "⿴": "g", "⿵": "f", "⿶": "f", "⿷": "f", "⿸": "f", "⿹": "f", "⿺": "f", "⿻": "f" };
function nodeText(node: IdsNode): string { return node.kind === "atom" ? node.char : node.operator + node.parts.map(nodeText).join(""); }
const OPERATOR_CHARS = new Set([...BINARY, ...TRIPLE]);

/** Sum atomic component totals for subordinate parts, expanding transparent nested IDS if needed. */
function strokesOf(node: IdsNode, resolver: CharacterSourceResolver, visiting: Set<string>): number | undefined {
  if (node.kind === "atom") {
    const own = resolver.totalStrokes(node.char);
    return Number.isInteger(own) && own! > 0 ? own : undefined;
  }
  // Operators themselves are not chars. A nested grouped component may still have a direct total.
  const text = nodeText(node);
  const direct = !OPERATOR_CHARS.has(text) ? resolver.totalStrokes(text) : undefined;
  if (Number.isInteger(direct) && direct! > 0) return direct;
  if (visiting.has(text)) return undefined;
  visiting.add(text);
  let sum = 0;
  for (const part of node.parts) { const n = strokesOf(part, resolver, visiting); if (n === undefined) { visiting.delete(text); return undefined; } sum += n; }
  visiting.delete(text);
  return sum > 0 ? sum : undefined;
}

/** Deterministic first-version rules: main = left/top/first/outer; subordinate = remaining parts. */
export function deriveStrokeStructure(char: string, resolver: CharacterSourceResolver): StrokeStructureEvidence {
  const raw = resolver.ids(char);
  const variants = typeof raw === "string" ? [raw] : raw ? [...raw] : [];
  const structures: CanonicalStructure[] = [];
  const counts: number[] = [];
  const decompositions: string[] = [];
  let sawValid = false; let compoundCount = 0;
  for (const source of variants) {
    const root = parseIds(source);
    if (!root) continue;
    sawValid = true; decompositions.push(source.trim());
    if (root.kind === "atom") { if (!structures.includes("d")) structures.push("d"); continue; }
    const structure: CanonicalStructure = isPin(root) ? "h" : IDS_TO_STRUCTURE[root.operator] ?? "d";
    if (!structures.includes(structure)) structures.push(structure);
    if (structure === "d") continue;
    compoundCount++;
    const subordinate = structure === "h" && root.kind === "op" ? root.parts.slice(1) : root.parts.slice(1);
    let total = 0; let known = true;
    for (const part of subordinate) { const n = strokesOf(part, resolver, new Set([char])); if (n === undefined) { known = false; break; } total += n; }
    if (known && total > 0) counts.push(total);
  }
  if (!sawValid) return { structures: [], decompositions: [], ambiguous: false, unknown: ["structure", "strokeBand"] };
  const ambiguous = structures.length > 1 || new Set(counts).size > 1;
  const rank: CanonicalStructure[] = ["a", "s", "d", "f", "g", "h", "j", "k"];
  structures.sort((a, b) => rank.indexOf(a) - rank.indexOf(b));
  const uniqueCount = new Set(counts).size === 1 && counts.length > 0 && counts.length === compoundCount;
  const unknown: Array<"structure" | "strokeBand"> = [];
  if (counts.length === 0 || !uniqueCount) unknown.push("strokeBand");
  const subordinateStrokes = uniqueCount ? counts[0] : undefined;
  const strokeBand = subordinateStrokes !== undefined ? strokeBandOf(subordinateStrokes) : undefined;
  return { structures, ...(subordinateStrokes !== undefined ? { subordinateStrokes } : {}), ...(strokeBand ? { strokeBand } : {}), decompositions, ambiguous, unknown };
}

/** Adapter for the existing description filter: unknown/ambiguous counts are never fabricated. */
export function characterFeaturesFromSources(char: string, resolver: CharacterSourceResolver): CharacterFeatures | undefined {
  const evidence = deriveStrokeStructure(char, resolver);
  if (evidence.structures.length === 0) return undefined;
  return { structures: evidence.structures, ...(evidence.subordinateStrokes !== undefined && !evidence.ambiguous ? { subordinateStrokes: evidence.subordinateStrokes } : {}) };
}
