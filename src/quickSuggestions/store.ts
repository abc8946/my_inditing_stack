import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface QuickSuggestion {
  id: string;
  target: string;
  /** Raw released Latin strings that produced this target. */
  triggers: string[];
  /** Missing entries were captured automatically, explicit includes M directive. */
  origin: "auto" | "manual" | "both";
  count: number;
  /** Active in quick suggestions. Third row additionally enables high-error auto replacement. */
  enabled: boolean;
  row: 0 | 1 | 2;
  x: number;
  color?: string;
  createdAt: number;
  updatedAt: number;
}
export interface QuickSuggestionData { version: 1; entries: QuickSuggestion[]; }
export function emptyQuickSuggestionData(): QuickSuggestionData { return { version: 1, entries: [] }; }
export function parseQuickSuggestionData(text: string): QuickSuggestionData {
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && (value as { version?: unknown }).version === 1 && Array.isArray((value as { entries?: unknown }).entries)) return value as QuickSuggestionData;
  } catch { /* corrupt private learning data must never affect prose */ }
  return emptyQuickSuggestionData();
}

/** Own quick-suggestion learning/bubble data, separate from replacement config. */
export class QuickSuggestionStore {
  private data: QuickSuggestionData;
  constructor(readonly filePath: string) {
    this.data = existsSync(filePath) ? parseQuickSuggestionData(readFileSync(filePath, "utf8")) : emptyQuickSuggestionData();
  }
  snapshot(): QuickSuggestionData { return { version: 1, entries: this.data.entries.map((entry) => ({ ...entry, triggers: [...entry.triggers] })) }; }
  save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.tmp`;
    const serialized = JSON.stringify(this.data, null, 2);
    writeFileSync(temp, serialized, "utf8");
    try { renameSync(temp, this.filePath); }
    catch {
      // Windows can transiently refuse replacing an existing destination.
      // Keep the data durable even when atomic rename is unavailable.
      writeFileSync(this.filePath, serialized, "utf8");
      try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    }
  }
  /** Auto capture: same source→target increments usage, never duplicates a bubble. */
  capture(source: string, target: string, id: string, now = Date.now()): QuickSuggestion {
    const existing = this.data.entries.find((entry) => entry.target === target && entry.triggers.includes(source));
    if (existing) {
      existing.count++;
      existing.updatedAt = now;
      if (existing.origin === "manual") existing.origin = "both";
      this.save(); return existing;
    }
    const sameTarget = this.data.entries.find((entry) => entry.target === target);
    if (sameTarget) {
      sameTarget.triggers.push(source); sameTarget.count++; sameTarget.updatedAt = now;
      if (sameTarget.origin === "manual") sameTarget.origin = "both";
      this.save(); return sameTarget;
    }
    const created: QuickSuggestion = { id, target, triggers: [source], origin: "auto", count: 1, enabled: true, row: 0, x: 0, createdAt: now, updatedAt: now };
    this.data.entries.push(created); this.save(); return created;
  }
  /**
   * Explicit ￥M@target@ registration. Idempotent per target; a manually
   * re-added disabled suggestion is reactivated in its remembered row.
   */
  registerManual(target: string, derivedTrigger: string, id: string, now = Date.now()): { entry: QuickSuggestion; created: boolean; reactivated: boolean } {
    const existing = this.data.entries.find((entry) => entry.target === target);
    if (existing) {
      const reactivated = !existing.enabled;
      existing.enabled = true; existing.updatedAt = now;
      if (existing.origin === "auto") existing.origin = "both";
      if (derivedTrigger && !existing.triggers.includes(derivedTrigger)) existing.triggers.push(derivedTrigger);
      this.save(); return { entry: existing, created: false, reactivated };
    }
    const entry: QuickSuggestion = { id, target, triggers: derivedTrigger ? [derivedTrigger] : [], origin: "manual", count: 0, enabled: true, row: 0, x: 0, createdAt: now, updatedAt: now };
    this.data.entries.push(entry); this.save(); return { entry, created: true, reactivated: false };
  }
  pendingEntries(): QuickSuggestion[] { return this.data.entries.filter((entry) => entry.enabled); }
  autoReplaceTargets(): QuickSuggestion[] { return this.data.entries.filter((entry) => entry.enabled && entry.row === 2); }
  trash(id: string): boolean { const entry = this.data.entries.find((e) => e.id === id); if (!entry) return false; entry.enabled = false; entry.updatedAt = Date.now(); this.save(); return true; }
  /** Explicit user bubble management: moved bubbles stay enabled; row 2 grants auto-replace eligibility. */
  setPlacement(id: string, placement: { row: 0 | 1 | 2; x?: number; color?: string }, now = Date.now()): QuickSuggestion | null {
    const entry = this.data.entries.find((item) => item.id === id);
    if (!entry) return null;
    entry.row = placement.row;
    if (typeof placement.x === "number" && Number.isFinite(placement.x)) entry.x = Math.max(0, Math.round(placement.x));
    if (typeof placement.color === "string") entry.color = placement.color;
    entry.enabled = true;
    entry.updatedAt = now;
    this.save();
    return entry;
  }
  restore(id: string, now = Date.now()): boolean {
    const entry = this.data.entries.find((item) => item.id === id);
    if (!entry) return false;
    entry.enabled = true; entry.updatedAt = now; this.save(); return true;
  }
}
