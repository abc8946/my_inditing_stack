/** Ctrl+5 … Ctrl+= send plain strings into the input stack. */
export const QUICK_SYMBOL_KEYS = ["5", "6", "7", "8", "9", "0", "-", "="] as const;
export type QuickSymbolKey = (typeof QUICK_SYMBOL_KEYS)[number];
export type QuickSymbols = Record<QuickSymbolKey, string>;

export const DEFAULT_QUICK_SYMBOLS: QuickSymbols = {
  "5": "(๑•̀ㅂ•́)و✧",
  "6": "=￣ω￣=",
  "7": "(｡•́︿•̀｡)",
  "8": "(￣▽￣)ノ",
  "9": "(´• ω •`)",
  "0": "(*/ω＼*)",
  "-": "(ง •̀_•́)ง",
  "=": "(╯°□°）╯︵ ┻━┻",
};

export function normalizeQuickSymbols(input: unknown): QuickSymbols {
  const result = { ...DEFAULT_QUICK_SYMBOLS };
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return result;
  }
  for (const key of QUICK_SYMBOL_KEYS) {
    const raw = (input as Record<string, unknown>)[key];
    if (typeof raw === "string") result[key] = raw;
  }
  return result;
}

export function isQuickSymbolKey(key: string): key is QuickSymbolKey {
  return (QUICK_SYMBOL_KEYS as readonly string[]).includes(key);
}

/**
 * Keys explicitly customized away from built-in defaults. An empty string is
 * an explicit "disabled" customization; UI filters it out by effective value.
 */
export function customQuickSymbolKeys(input: unknown): QuickSymbolKey[] {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return [];
  return QUICK_SYMBOL_KEYS.filter((key) => {
    const raw = (input as Record<string, unknown>)[key];
    return typeof raw === "string" && raw !== DEFAULT_QUICK_SYMBOLS[key];
  });
}

export function normalizeQuickSymbolCustomKeys(input: unknown): QuickSymbolKey[] {
  if (!Array.isArray(input)) return [];
  return QUICK_SYMBOL_KEYS.filter((key) => input.includes(key));
}
