import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ShortShadow, TrackingState } from "./model";

export interface StoredMember {
  start: number;
  end: number;
  text: string;
  origin: boolean;
  /** Updated as the editable document is reconciled. */
  line?: number;
  column?: number;
}

export interface TrackingAnchor {
  id: string;
  documentUri: string;
  kind: "track" | "correct";
  raw: string;
  indexValue?: string;
  customName?: string;
  expectedMemberCount?: number;
  /** Output offsets in the commit that created this anchor. */
  members?: StoredMember[];
  createdAt: number;
  updatedAt: number;
  createdLine: number;
  /** Baseline snapshots are private, never written into the user's prose. */
  baselineText: string;
  baselineLine: number;
  shadow: ShortShadow;
  state: TrackingState;
  score: number;
  reasons: string[];
  userConfirmed: boolean;
  bookmarkId?: string;
  bookmarkLabel?: string;
  bookmarkConflict: boolean;
  orphaned: boolean;
}

export interface TrackingStoreData {
  version: 1;
  anchors: TrackingAnchor[];
}

export function emptyTrackingData(): TrackingStoreData {
  return { version: 1, anchors: [] };
}

export function parseTrackingData(text: string): TrackingStoreData {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && (parsed as { version?: unknown }).version === 1 && Array.isArray((parsed as { anchors?: unknown }).anchors)) {
      return parsed as TrackingStoreData;
    }
  } catch { /* corrupted private state falls back to empty, never deletes user text */ }
  return emptyTrackingData();
}

/** Own metadata is authoritative. Writes only to the extension-private path. */
export class TrackingStore {
  private data: TrackingStoreData;
  constructor(readonly filePath: string) {
    this.data = existsSync(filePath) ? parseTrackingData(readFileSync(filePath, "utf8")) : emptyTrackingData();
  }
  snapshot(): TrackingStoreData {
    return { version: 1, anchors: this.data.anchors.map((a) => ({ ...a })) };
  }
  save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.data, null, 2), "utf8");
    renameSync(temporary, this.filePath);
  }
  upsert(anchor: TrackingAnchor): void {
    const at = this.data.anchors.findIndex((candidate) => candidate.id === anchor.id);
    if (at >= 0) this.data.anchors[at] = anchor;
    else this.data.anchors.push(anchor);
  }
  remove(id: string): boolean {
    const at = this.data.anchors.findIndex((candidate) => candidate.id === id);
    if (at < 0) return false;
    this.data.anchors.splice(at, 1);
    return true;
  }
  forDocument(documentUri: string): TrackingAnchor[] {
    return this.data.anchors.filter((anchor) => anchor.documentUri === documentUri);
  }
}
