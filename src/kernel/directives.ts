/**
 * Out-stack short directives. The input stack always stores raw text; this
 * module is the single pure expansion pass used when a frame is committed.
 *
 * Grammar: (￥|¥) UPPERCASE [ "@" non-empty-single-line-without-@ "@" ].
 * R creates tracking entries (only following occurrences in this frame);
 * C creates invisible correction entries. Unknown letters and malformed
 * directives are preserved literally.
 */
export const DEFAULT_TRACKING_PLACEHOLDER = "【待追踪】";

export type DirectiveToken =
  | { kind: "track"; letter: "R"; raw: string; value: string; parameter?: string }
  | { kind: "correct"; letter: "C"; raw: string; name?: string }
  | { kind: "suggest"; letter: "M"; raw: string; target: string };

export interface TrackingMember {
  start: number;
  end: number;
  text: string;
  /** True for the value written by the directive itself. */
  origin: boolean;
}

export interface TrackDirective {
  kind: "track";
  /** Index in `directives` order; stable only within this expansion result. */
  group: number;
  raw: string;
  value: string;
  start: number;
  /** Members are in output text order. Ranges are UTF-16 half-open. */
  members: TrackingMember[];
}

export interface CorrectDirective {
  kind: "correct";
  raw: string;
  /** Explicit name when supplied; otherwise dynamic line naming at the UI. */
  name?: string;
  /** UTF-16 output offset where the invisible directive was anchored. */
  start: number;
  line: number;
  lineText: string;
}

export interface SuggestDirective {
  kind: "suggest";
  raw: string;
  /** The word written to the prose and explicitly added to quick suggestions. */
  target: string;
  /** UTF-16 offset in the expanded text where the target was written. */
  start: number;
}

export type ExpandedDirective = TrackDirective | CorrectDirective | SuggestDirective;

export interface DirectiveExpansion {
  text: string;
  directives: ExpandedDirective[];
}

interface RawSegment {
  kind: "text" | "directive";
  raw: string;
  outputStart: number;
  outputEnd: number;
  token?: DirectiveToken;
}

/**
 * Parse one token at a currency symbol. Returns null for malformed R/C or
 * unknown letters; in both cases the caller keeps the original characters.
 */
function parseAt(raw: string, start: number): { token: DirectiveToken; end: number } | null {
  const symbol = raw[start];
  if (symbol !== "￥" && symbol !== "¥") return null;
  const letter = raw[start + 1];
  if (!letter || !/^[A-Z]$/.test(letter)) return null;
  if (letter !== "R" && letter !== "C" && letter !== "M") return null;
  const next = raw[start + 2];
  if (next !== "@") {
    if (letter === "M") return null;
    return {
      token: letter === "R"
        ? { kind: "track", letter: "R", raw: raw.slice(start, start + 2), value: DEFAULT_TRACKING_PLACEHOLDER }
        : { kind: "correct", letter: "C", raw: raw.slice(start, start + 2) },
      end: start + 2,
    };
  }
  const close = raw.indexOf("@", start + 3);
  if (close < 0) return null;
  const parameter = raw.slice(start + 3, close);
  if (parameter.length === 0 || /[\r\n]/.test(parameter)) return null;
  // The next @ is necessarily the first close delimiter, so parameter has no @.
  const end = close + 1;
  const token: DirectiveToken = letter === "R"
    ? { kind: "track", letter: "R", raw: raw.slice(start, end), value: parameter, parameter }
    : letter === "C"
      ? { kind: "correct", letter: "C", raw: raw.slice(start, end), name: parameter }
      : { kind: "suggest", letter: "M", raw: raw.slice(start, end), target: parameter };
  return { token, end };
}

/**
 * Expand directives without losing literal text. R's value is visible and is
 * its origin member; following literal occurrences of the same value join the
 * most recent R of that value. A newer same-value R overrides only the future.
 * Other values never override one another. Overlapping claims of different
 * values are resolved leftmost-longest, then most-recent-directive.
 */
export function expandDirectives(raw: string): DirectiveExpansion {
  const segments: RawSegment[] = [];
  let output = "";
  for (let at = 0; at < raw.length && at >= 0;) {
    const symbolAt = raw.indexOf("￥", at) >= 0 || raw.indexOf("¥", at) >= 0
      ? Math.min(...[raw.indexOf("￥", at), raw.indexOf("¥", at)].filter((index) => index >= 0))
      : -1;
    if (symbolAt < 0) {
      const start = output.length;
      output += raw.slice(at);
      segments.push({ kind: "text", raw: raw.slice(at), outputStart: start, outputEnd: output.length });
      break;
    }
    if (symbolAt > at) {
      const plain = raw.slice(at, symbolAt);
      const start = output.length;
      output += plain;
      segments.push({ kind: "text", raw: plain, outputStart: start, outputEnd: output.length });
    }
    const parsed = parseAt(raw, symbolAt);
    if (!parsed) {
      // Preserve this currency symbol literally; continue scanning after it.
      const literal = raw[symbolAt]!;
      const start = output.length;
      output += literal;
      segments.push({ kind: "text", raw: literal, outputStart: start, outputEnd: output.length });
      at = symbolAt + 1;
      continue;
    }
    const start = output.length;
    let emitted = "";
    if (parsed.token.kind === "track") emitted = parsed.token.value;
    else if (parsed.token.kind === "suggest") emitted = parsed.token.target;
    output += emitted;
    segments.push({
      kind: "directive",
      raw: raw.slice(symbolAt, parsed.end),
      outputStart: start,
      outputEnd: output.length,
      token: parsed.token,
    });
    at = parsed.end;
  }

  const tracks: TrackDirective[] = [];
  const active = new Map<string, TrackDirective>();
  // Insertion order is directive occurrence order.
  for (const segment of segments) {
    if (segment.kind === "directive" && segment.token) {
      if (segment.token.kind === "track") {
        const group: TrackDirective = {
          kind: "track",
          group: tracks.length,
          raw: segment.token.raw,
          value: segment.token.value,
          start: segment.outputStart,
          members: [{ start: segment.outputStart, end: segment.outputEnd, text: segment.token.value, origin: true }],
        };
        tracks.push(group);
        active.set(group.value, group);
      }
      continue;
    }
    // Plain text: assign each occurrence to the most recent active R with that
    // value. Longest value wins at a shared start; on equal length newest wins.
    const plain = segment.raw;
    const values = [...active.keys()].filter((value) => value.length > 0 && plain.includes(value));
    if (values.length === 0) continue;
    let cursor = 0;
    while (cursor < plain.length) {
      let best: { value: string; group: TrackDirective } | null = null;
      for (const value of values) {
        const found = plain.indexOf(value, cursor);
        if (found < 0) continue;
        if (
          !best ||
          found < plain.indexOf(best.value, cursor) ||
          (found === plain.indexOf(best.value, cursor) &&
            (value.length > best.value.length ||
              (value.length === best.value.length && tracks.indexOf(active.get(value)!) > tracks.indexOf(best.group))))
        ) {
          best = { value, group: active.get(value)! };
        }
      }
      if (!best) break;
      const found = plain.indexOf(best.value, cursor);
      best.group.members.push({
        start: segment.outputStart + found,
        end: segment.outputStart + found + best.value.length,
        text: best.value,
        origin: false,
      });
      cursor = found + best.value.length;
    }
  }

  const directives: ExpandedDirective[] = tracks;
  for (const segment of segments) {
    if (segment.kind !== "directive" || segment.token?.kind !== "correct") continue;
    const token = segment.token;
    const before = output.slice(0, segment.outputStart);
    const lineStart = before.lastIndexOf("\n") + 1;
    const lineEndRaw = output.indexOf("\n", segment.outputStart);
    const lineEnd = lineEndRaw < 0 ? output.length : lineEndRaw;
    directives.push({
      kind: "correct",
      raw: token.raw,
      name: token.name,
      start: segment.outputStart,
      line: before.split("\n").length,
      lineText: output.slice(lineStart, lineEnd),
    });
  }
  for (const segment of segments) {
    if (segment.kind !== "directive" || segment.token?.kind !== "suggest") continue;
    directives.push({
      kind: "suggest",
      raw: segment.token.raw,
      target: segment.token.target,
      start: segment.outputStart,
    });
  }
  directives.sort((a, b) => a.start - b.start);
  return { text: output, directives };
}
