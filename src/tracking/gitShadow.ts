import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeTextLines } from "./model";

/**
 * Private Git-backed line relocation. We never touch the user's worktree,
 * index, branches or hooks: only a temporary directory and `git merge-file`.
 */
export type RelocationResult =
  | { status: "located"; line: number; originalLine: number; text: string }
  | { status: "conflict"; reason: string }
  | { status: "unavailable"; reason: string };

export function splitDocumentLines(text: string): string[] {
  return normalizeTextLines(text);
}

/** Insert a unique paired sentinel around one 1-based line in a shadow copy. */
export function buildMarkedShadow(
  originalText: string,
  lineNumber: number,
  markerId: string,
): { shadowText: string; open: string; close: string } {
  const open = `⟦TS⟧SHADOW:${markerId}:OPEN`;
  const close = `⟦TS⟧SHADOW:${markerId}:CLOSE`;
  const lines = splitDocumentLines(originalText);
  const at = lineNumber - 1;
  if (!Number.isInteger(at) || at < 0 || at >= Math.max(1, lines.length)) {
    throw new RangeError(`line ${lineNumber} is out of range`);
  }
  if (lines.length === 1 && lines[0] === "") {
    return { shadowText: `${open}\n\n${close}`, open, close };
  }
  lines.splice(at, 0, open);
  lines.splice(at + 2, 0, close);
  return { shadowText: lines.join("\n"), open, close };
}

function runGitMergeFile(ours: string, base: string, marked: string): { output: string; status: number | null; error?: string } {
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "ts-tracking-merge-"));
    const oursPath = join(dir, "current.txt");
    const basePath = join(dir, "baseline.txt");
    const markedPath = join(dir, "shadow.txt");
    writeFileSync(oursPath, ours, "utf8");
    writeFileSync(basePath, base, "utf8");
    writeFileSync(markedPath, marked, "utf8");
    const result = spawnSync(
      "git",
      ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "merge-file", "-p", oursPath, basePath, markedPath],
      { encoding: "utf8", timeout: 15_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
    );
    if (result.error) return { output: "", status: null, error: result.error.message };
    return { output: result.stdout ?? "", status: result.status };
  } catch (error) {
    return { output: "", status: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort private temp cleanup */ }
    }
  }
}

function runGitDiffFiles(base: string, current: string): { output: string; status: number | null; error?: string } {
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "ts-tracking-diff-"));
    const basePath = join(dir, "baseline.txt");
    const currentPath = join(dir, "current.txt");
    writeFileSync(basePath, base, "utf8");
    writeFileSync(currentPath, current, "utf8");
    const result = spawnSync(
      "git",
      ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--unified=0", "--", basePath, currentPath],
      { encoding: "utf8", timeout: 15_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
    );
    if (result.error) return { output: "", status: null, error: result.error.message };
    return { output: result.stdout ?? "", status: result.status };
  } catch (error) {
    return { output: "", status: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
  }
}

/**
 * Map unchanged old lines using Git's zero-context diff hunks. Lines inside a
 * changed hunk are never guessed, even if a replacement happens to contain
 * identical text. This complements merge-file when nearby edits conflict.
 */
export function mapUnchangedLinesByGitDiff(baselineText: string, currentText: string): Map<number, number> | null {
  const result = runGitDiffFiles(baselineText, currentText);
  if (result.status === null || (result.status !== 0 && result.status !== 1)) return null;
  const mapping = new Map<number, number>();
  const oldLines = splitDocumentLines(baselineText);
  const newLines = splitDocumentLines(currentText);
  if (result.status === 0) {
    if (oldLines.length !== newLines.length) return null;
    for (let i = 0; i < oldLines.length; i++) if (oldLines[i] === newLines[i]) mapping.set(i + 1, i + 1);
    return mapping;
  }
  let oldPos = 1;
  let newPos = 1;
  const hunkPattern = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  let match: RegExpExecArray | null;
  while ((match = hunkPattern.exec(result.output)) !== null) {
    const oldStart = Number(match[1]);
    const oldCount = match[2] === undefined ? 1 : Number(match[2]);
    const newStart = Number(match[3]);
    const newCount = match[4] === undefined ? 1 : Number(match[4]);
    const oldRangeStart = oldCount > 0 ? oldStart : oldStart + 1;
    const unchangedEnd = oldRangeStart - 1;
    for (let oldLine = oldPos; oldLine <= unchangedEnd; oldLine++) {
      const newLine = newPos + (oldLine - oldPos);
      if (oldLine >= 1 && oldLine <= oldLines.length && newLine >= 1 && newLine <= newLines.length && oldLines[oldLine - 1] === newLines[newLine - 1]) {
        mapping.set(oldLine, newLine);
      }
    }
    oldPos = oldCount > 0 ? oldStart + oldCount : oldRangeStart;
    newPos = newStart + newCount;
  }
  for (let oldLine = oldPos; oldLine <= oldLines.length; oldLine++) {
    const newLine = newPos + (oldLine - oldPos);
    if (newLine >= 1 && newLine <= newLines.length && oldLines[oldLine - 1] === newLines[newLine - 1]) mapping.set(oldLine, newLine);
  }
  return mapping;
}

/**
 * Replay a paired marker insertion onto the current clean text through Git
 * three-way merge. Only an unchanged target line with a unique marker pair is
 * a located result; conflicts/deletions degrade to later content layers.
 */
export function locateUnchangedLineByGit(
  baselineText: string,
  currentText: string,
  originalLine: number,
  markerId: string,
): RelocationResult {
  let marked: ReturnType<typeof buildMarkedShadow>;
  try {
    marked = buildMarkedShadow(baselineText, originalLine, markerId);
  } catch (error) {
    return { status: "conflict", reason: error instanceof Error ? error.message : String(error) };
  }
  const merged = runGitMergeFile(currentText, baselineText, marked.shadowText);
  if (merged.status === null) return { status: "unavailable", reason: merged.error ?? "git could not be started" };
  if (merged.status !== 0) {
    // Nearby edits can cause a merge conflict although the target line itself
    // is untouched. Zero-context Git diff gives conservative unchanged-line
    // correspondence without touching the conflicting shadow.
    const mapped = mapUnchangedLinesByGitDiff(baselineText, currentText);
    const originalText = splitDocumentLines(baselineText)[originalLine - 1];
    const line = mapped?.get(originalLine);
    if (line !== undefined && originalText !== undefined && splitDocumentLines(currentText)[line - 1] === originalText) {
      return { status: "located", line, originalLine, text: originalText };
    }
    return { status: "conflict", reason: `git merge-file exited ${merged.status}` };
  }
  const lines = merged.output.split(/\r\n|\n|\r/);
  const opens = lines.flatMap((line, index) => line === marked.open ? [index] : []);
  const closes = lines.flatMap((line, index) => line === marked.close ? [index] : []);
  if (opens.length !== 1 || closes.length !== 1 || closes[0]! <= opens[0]! + 1) {
    return { status: "conflict", reason: "marker pair was lost, duplicated, or collapsed" };
  }
  const between = lines.slice(opens[0]! + 1, closes[0]!);
  // No other marker/conflict content is allowed inside our paired sentinel.
  if (between.some((line) => line.includes("⟦TS⟧SHADOW:") || /^(<<<<<<<|=======|>>>>>>>)/.test(line))) {
    return { status: "conflict", reason: "ambiguous or conflicting region around marker" };
  }
  const originalText = splitDocumentLines(baselineText)[originalLine - 1];
  if (between.length !== 1 || between[0] !== originalText) {
    return { status: "conflict", reason: "target line was edited or is no longer uniquely delimited" };
  }
  return { status: "located", line: opens[0]! + 2, originalLine, text: between[0]! };
}

export function gitExecutableAvailable(): boolean {
  const probe = spawnSync("git", ["--version"], { encoding: "utf8", timeout: 5000, windowsHide: true });
  return !probe.error && probe.status === 0;
}
