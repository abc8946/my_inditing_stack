import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TrackingStore, parseTrackingData, type TrackingAnchor } from "../src/tracking/store";
import { captureShortShadow } from "../src/tracking/model";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("private tracking metadata store", () => {
  const anchor = (id: string, state: 1 | 2 | 3 | 4): TrackingAnchor => ({
    id, documentUri: "file:///novel/ch1.txt", kind: "correct", raw: "￥C@核对@", customName: "核对", createdAt: 1, updatedAt: 1,
    createdLine: 2, baselineText: "一行\n核对金额\n尾行", baselineLine: 2, shadow: captureShortShadow("一行\n核对金额\n尾行", 1, ""),
    state, score: 100, reasons: [], userConfirmed: false, bookmarkConflict: false, orphaned: false,
  });

  it("persists our anchors atomically, updates by stable id and scopes by document", () => {
    const dir = mkdtempSync(join(tmpdir(), "ts-store-")); dirs.push(dir);
    const path = join(dir, "private", "tracking.json");
    const store = new TrackingStore(path);
    store.upsert(anchor("a1", 1)); store.upsert(anchor("a2", 2)); store.upsert({ ...anchor("a1", 1), state: 2, reasons: ["数量不一致"] }); store.save();
    const reopened = new TrackingStore(path);
    expect(reopened.snapshot().anchors).toHaveLength(2);
    expect(reopened.forDocument("file:///novel/ch1.txt").find((a) => a.id === "a1")).toMatchObject({ state: 2, reasons: ["数量不一致"] });
    expect(reopened.forDocument("file:///other")).toEqual([]);
    expect(reopened.remove("a1")).toBe(true); expect(reopened.remove("missing")).toBe(false);
  });

  it("falls back to empty metadata for corrupted private JSON without touching prose", () => {
    const dir = mkdtempSync(join(tmpdir(), "ts-store-corrupt-")); dirs.push(dir);
    const path = join(dir, "tracking.json");
    const prose = join(dir, "novel.txt"); writeFileSync(prose, "真正原文￥C", "utf8");
    writeFileSync(path, "{broken", "utf8");
    expect(new TrackingStore(path).snapshot()).toEqual({ version: 1, anchors: [] });
    expect(readFileSync(prose, "utf8")).toBe("真正原文￥C");
    expect(parseTrackingData('{"version":2,"anchors":[]}')).toEqual({ version: 1, anchors: [] });
  });
});
