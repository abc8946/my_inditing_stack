/** Deterministic voice number normalization. First version: keep or ordinary Chinese. */
export type VoiceNumberMode = "keep" | "chinese";

const DIGITS = "零一二三四五六七八九";
const SMALL_UNITS = ["", "十", "百", "千"];
const BIG_UNITS = ["", "万", "亿", "兆"];

function sectionToChinese(value: number): string {
  let result = "";
  let pendingZero = false;
  for (let position = 3; position >= 0; position--) {
    const divisor = 10 ** position;
    const digit = Math.floor(value / divisor) % 10;
    if (digit === 0) {
      if (result.length > 0) pendingZero = true;
    } else {
      if (pendingZero) { result += "零"; pendingZero = false; }
      result += DIGITS[digit]! + (SMALL_UNITS[position] ?? "");
    }
  }
  // 10–19 read 十, 十一… rather than 一十, 一十一. Higher positions such as
  // 110 still retain 一十 inside 一百一十.
  return value >= 10 && value < 20 && result.startsWith("一十") ? result.slice(1) : result;
}

/** Canonical lower-case Chinese reading; uses 二 (not 两) and no financial forms. */
export function integerToChinese(input: string): string | null {
  if (!/^\d+$/.test(input) || input.length > 12) return null;
  if (input.length > 1 && input.startsWith("0")) return null;
  const value = Number(input);
  if (!Number.isSafeInteger(value) || value < 0) return null;
  if (value === 0) return "零";
  const groups: number[] = [];
  let remaining = value;
  while (remaining > 0) { groups.push(remaining % 10000); remaining = Math.floor(remaining / 10000); }
  if (groups.length > BIG_UNITS.length) return null;
  let result = "";
  let pendingZero = false;
  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index]!;
    if (group === 0) { if (result.length > 0) pendingZero = true; continue; }
    if (result.length > 0 && (pendingZero || group < 1000)) result += "零";
    result += sectionToChinese(group) + BIG_UNITS[index];
    pendingZero = false;
  }
  return result;
}

function readDigits(input: string): string {
  return Array.from(input, (char) => DIGITS[Number(char)] ?? char).join("");
}

function decimalToChinese(integer: string, fraction: string): string | null {
  if (integer.length > 1 && integer.startsWith("0")) return null;
  const head = integerToChinese(integer);
  return head === null ? null : `${head}点${readDigits(fraction)}`;
}

/**
 * Only runs at the voice open-fence closure hook. Valid R/C/M directive
 * arguments are opaque; decimal/version/range/model/phone-like tokens and
 * anything ambiguous stay byte-for-byte unchanged.
 */
export function normalizeVoiceNumbers(text: string, mode: VoiceNumberMode): string {
  if (mode === "keep" || text.length === 0) return text;
  const protectedRanges: Array<[number, number]> = [];
  const directive = /(?:￥|¥)(?:R|C|M)@[^@\r\n]+@/g;
  for (const match of text.matchAll(directive)) {
    const start = match.index ?? 0;
    protectedRanges.push([start, start + match[0].length]);
  }
  const isProtected = (start: number, end: number) => protectedRanges.some(([from, to]) => start < to && end > from);
  const numbers = /[+-]?\d+(?:\.\d+)?%?/g;
  let output = "";
  let cursor = 0;
  for (const match of text.matchAll(numbers)) {
    const start = match.index ?? 0;
    const token = match[0];
    output += text.slice(cursor, start);
    cursor = start + token.length;
    const before = start > 0 ? text[start - 1]! : "";
    const after = text[cursor] ?? "";
    const nextAfter = text[cursor + 1] ?? "";
    const previous = text[start - 1] ?? "";
    const afterAlphanumeric = /[A-Za-z0-9_/~～]/.test(after) && !(token.endsWith("%") && /\d/.test(after));
    const technicalBoundary = /[A-Za-z0-9_.,$#\\:/~～：]/.test(before) || afterAlphanumeric || (after === "." && /\d/.test(nextAfter)) || (([",", "-", ":", "："].includes(after)) && /\d/.test(nextAfter)) || before === "-" && /[A-Za-z0-9]/.test(previous) || isProtected(start, cursor);
    if (technicalBoundary) { output += token; continue; }
    let negative = token.startsWith("-");
    const positiveSign = token.startsWith("+");
    if (positiveSign) { output += token; continue; }
    const percent = token.endsWith("%");
    let numeric = token.replace(/^[+-]/, "").replace(/%$/, "");
    const dot = numeric.indexOf(".");
    const integer = dot >= 0 ? numeric.slice(0, dot) : numeric;
    const fraction = dot >= 0 ? numeric.slice(dot + 1) : "";
    if (/^0\d+/.test(integer)) { output += token; continue; }
    if (integer.length >= 7 && dot < 0) { output += token; continue; }
    if (fraction.length > 0 && fraction.endsWith("0") && fraction.length > 6) { output += token; continue; }
    let converted: string | null;
    if (!percent && dot < 0 && integer.length === 4 && after === "年" && !negative) {
      converted = readDigits(integer);
    } else if (dot >= 0) {
      converted = decimalToChinese(integer, fraction);
    } else {
      converted = integerToChinese(integer);
    }
    if (converted === null) { output += token; continue; }
    if (percent) converted = negative ? `负百分之${converted}` : `百分之${converted}`;
    else if (negative) converted = `负${converted}`;
    output += converted;
  }
  output += text.slice(cursor);
  return output;
}
