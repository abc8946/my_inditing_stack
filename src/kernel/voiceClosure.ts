import { normalizeVoiceNumbers, type VoiceNumberMode } from "./voiceNumbers";

export type VoicePunctuationMode = "keep" | "clear";

export interface VoiceClosureOptions {
  punctuation: VoicePunctuationMode;
  numbers: VoiceNumberMode;
}

/** Voice Auto-punctuation set: sentence pauses only. ASCII '.' is deliberately excluded. */
const CLEARABLE = new Set(["，", "。", "！", "？", "、", "；", "：", ",", "!", "?", ";", ":"]);
const DIRECTIVE = /(?:￥|¥)(?:R|C|M)@[^@\r\n]+@/g;

/**
 * Apply the voice-suite closure policy once to the open-period text. Valid
 * directive arguments are opaque and never normalized. Chinese decimal point /
 * ASCII full stop '.' is never removed; ASCII comma and colon between digits
 * (thousands/time) are protected as well.
 */
export function transformVoiceClosure(text: string, options: VoiceClosureOptions): string {
  let punctuationHandled = text;
  if (options.punctuation === "clear") {
    const protectedRanges: Array<[number, number]> = [];
    for (const match of text.matchAll(DIRECTIVE)) {
      const start = match.index ?? 0;
      protectedRanges.push([start, start + match[0].length]);
    }
    const isProtected = (index: number) => protectedRanges.some(([from, to]) => index >= from && index < to);
    let kept = "";
    for (let index = 0; index < text.length; index++) {
      const char = text[index]!;
      if (!CLEARABLE.has(char) || isProtected(index)) { kept += char; continue; }
      const previous = index > 0 ? text[index - 1]! : "";
      const next = text[index + 1] ?? "";
      // Keep numeric separators (time 8:30, thousands 1,000); do not touch '.'.
      if ((char === ":" || char === "," || char === "：") && /\d/.test(previous) && /\d/.test(next)) {
        kept += char;
        continue;
      }
      // Dropped automatically; no whitespace is inserted in its place.
    }
    punctuationHandled = kept;
  }
  return normalizeVoiceNumbers(punctuationHandled, options.numbers);
}
