import { randomUUID } from "node:crypto";
import { join } from "node:path";
import * as vscode from "vscode";
import { pinyin } from "pinyin-pro";
import type { CommitResult, ExpandedDirective } from "../kernel";
import { QuickSuggestionStore } from "../quickSuggestions/store";
import { RimeLexiconService } from "./rimeLexiconService";
import type { QuickSuggestionCandidate } from "../quickSuggestions/query";
import { countOccurrences, captureShortShadow, correctionLabel, normalizeTextLines, type TrackingState } from "../tracking/model";
import { locateUnchangedLineByGit } from "../tracking/gitShadow";
import { recoverByShortShadow } from "../tracking/recover";
import { TrackingStore, type TrackingAnchor } from "../tracking/store";

/**
 * Extension-side owner of our persistent metadata. Git/Bookmarks/content are
 * only location evidence; records in `TrackingStore` remain authoritative.
 */
export class TrackingService implements vscode.Disposable {
  readonly store: TrackingStore;
  readonly quickSuggestions: QuickSuggestionStore;
  readonly rimeLexicon: RimeLexiconService;
  bookmarkNote = "Bookmarks 适配探测中；追踪数据始终以自有锚点为准";
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(context: vscode.ExtensionContext, private readonly debounceMs = 180) {
    this.store = new TrackingStore(join(context.globalStorageUri.fsPath, "tracking.json"));
    this.quickSuggestions = new QuickSuggestionStore(join(context.globalStorageUri.fsPath, "quick-suggestions.json"));
    this.rimeLexicon = new RimeLexiconService(context.asAbsolutePath("resources/rime-pinyin-simp.index.json.gz"));
    this.disposables.push(this.changed, vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length > 0 && event.document.uri.scheme !== "output") this.schedule(event.document);
    }), vscode.workspace.onDidCloseTextDocument((document) => {
      const key = document.uri.toString();
      const timer = this.pending.get(key);
      if (timer) { clearTimeout(timer); this.pending.delete(key); }
    }));
  }

  dispose(): void {
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    for (const item of this.disposables) item.dispose();
  }

  setBookmarkNote(note: string): void {
    this.bookmarkNote = note;
    this.changed.fire();
  }

  private schedule(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    if (this.store.forDocument(key).length === 0) return;
    const previous = this.pending.get(key);
    if (previous) clearTimeout(previous);
    // Coalesce rapid keystrokes but always reconcile the latest buffer; never
    // wait for save, source-control commit, or an explicit user command.
    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.reconcileDocument(document);
    }, this.debounceMs);
    this.pending.set(key, timer);
  }

  /** Called only after targetTracker.commit succeeded. */
  registerCommitted(commit: CommitResult, document: vscode.TextDocument, insertedStartOffset: number): TrackingAnchor[] {
    const allDirectives = commit.directives ?? [];
    for (const directive of allDirectives) {
      if (directive.kind !== "suggest") continue;
      let derived = "";
      try {
        derived = pinyin(directive.target, { type: "array", toneType: "none", v: true }).join("");
      } catch { /* output still succeeds; user can correct trigger later */ }
      this.quickSuggestions.registerManual(directive.target, derived, randomUUID());
    }
    const directives = allDirectives.filter((directive) => directive.kind !== "suggest");
    if (directives.length === 0) return [];
    const uri = document.uri.toString();
    const text = document.getText();
    const inserted = commit.insertedText;
    const startLineZero = document.positionAt(insertedStartOffset).line;
    const now = Date.now();
    const existing = this.store.forDocument(uri);
    const created: TrackingAnchor[] = [];
    const ids = directives.map(() => randomUUID());
    for (const directive of directives) {
      const id = ids.shift()!;
      const relativeLine = directive.kind === "correct"
        ? directive.line
        : countLineBreaks(commit.text, directive.members[0]?.start ?? 0) + 1;
      const line = Math.min(text.split(/\r\n|\n|\r/).length, startLineZero + relativeLine);
      const lines = normalizeTextLines(text);
      // Use the actual final target line. In the normal out-of-stack case the
      // inserted logical text begins at the selection and maps line-for-line.
      let targetText = lines[line - 1] ?? "";
      if (directive.kind === "correct") targetText = targetText;
      const indexValue = directive.kind === "track" ? directive.value : "";
      const shadow = captureShortShadow(text, line - 1, indexValue);
      let state: TrackingState = 1;
      let score = 100;
      const reasons: string[] = [];
      if (directive.kind === "track") {
        const expected = directive.members.length;
        const priorSame = existing.filter((a) => a.kind === "track" && a.indexValue === directive.value);
        const priorExpected = priorSame.reduce((sum, a) => sum + (a.expectedMemberCount ?? 0), 0);
        const totalVisible = countOccurrences(text, directive.value);
        const thisGroupVisible = totalVisible - priorExpected;
        if (thisGroupVisible !== expected) {
          state = 2; score = 85;
          reasons.push(`索引数量不一致：该组应有 ${expected}，实际可见归属候选 ${thisGroupVisible}`);
        } else if (shadow.rT > 1 || shadow.rI > 1) {
          state = 2; score = shadow.rT > 1 ? 85 : 89;
          reasons.push(shadow.rT > 1 ? "基线目标行在上下文中重复，需确认" : "基线索引重复，需确认行内位置");
        }
      } else if (shadow.rT > 1) {
        state = 2; score = 85; reasons.push("基线目标行重复，纠错锚点需确认");
      }
      const relativeStart = directive.kind === "correct" ? directive.start : directive.members[0]?.start ?? 0;
      const firstLineStart = text.lastIndexOf("\n", Math.max(0, insertedStartOffset + relativeStart - 1)) + 1;
      const column = Math.max(0, insertedStartOffset + relativeStart - firstLineStart);
      const anchor: TrackingAnchor = {
        id, documentUri: uri, kind: directive.kind, raw: directive.raw,
        ...(directive.kind === "track"
          ? { indexValue: directive.value, expectedMemberCount: directive.members.length, members: directive.members.map((m) => ({ ...m, line: startLineZero + countLineBreaks(commit.text, m.start) + 1, column: m.start - (commit.text.lastIndexOf("\n", Math.max(0, m.start - 1)) + 1) })) }
          : { ...(directive.name ? { customName: directive.name } : {}), column }),
        createdAt: now, updatedAt: now, createdLine: line,
        baselineText: text, baselineLine: line, shadow,
        state, score, reasons, userConfirmed: false, bookmarkConflict: false, orphaned: false,
      };
      this.store.upsert(anchor);
      created.push(anchor);
    }
    this.store.save();
    this.changed.fire();
    return created;
  }

  /** Called after the user accepts a quick-suggestion popup result. */
  captureQuickSuggestion(source: string, target: string): boolean {
    if (!source || !target) return false;
    this.quickSuggestions.capture(source, target, randomUUID());
    this.changed.fire();
    return true;
  }

  /** Captured bubbles first, then strict open-lexicon candidates. Loads gzip lazily. */
  queryQuickSuggestions(raw: string, tones?: readonly (number | undefined)[], limit = 30): QuickSuggestionCandidate[] {
    return this.rimeLexicon.query(raw, this.quickSuggestions.snapshot().entries, tones, limit);
  }

  /** Reconcile every anchor of one document against its latest in-memory buffer. */
  reconcileDocument(document: vscode.TextDocument): void {
    const uri = document.uri.toString();
    const anchors = this.store.forDocument(uri);
    if (anchors.length === 0) return;
    const text = document.getText();
    let dirty = false;
    for (const anchor of anchors) {
      if (anchor.bookmarkConflict) continue;
      const candidates = recoverByShortShadow({
        kind: anchor.kind, baselineText: anchor.baselineText, baselineLine: anchor.baselineLine,
        shadow: anchor.shadow, ...(anchor.indexValue ? { indexValue: anchor.indexValue } : {}),
      }, text);
      let best = candidates[0];
      // Git is continuity evidence and keeps the original among exact copies.
      const relocated = locateUnchangedLineByGit(anchor.baselineText, text, anchor.baselineLine, anchor.id);
      if (relocated.status === "located") {
        const preferred = candidates.find((c) => c.line === relocated.line && c.evidence === "exact");
        if (preferred && (!best || preferred.score.final >= best.score.final)) best = preferred;
      }
      let state: TrackingState = best?.score.state ?? 4;
      let score = best?.score.final ?? 0;
      const reasons = best ? [...best.score.reasons] : ["失联：目标行、索引持有者与可用上下文均未找到"];
      // Whole R-group integrity includes inherited members outside origin line.
      if (anchor.kind === "track" && anchor.indexValue && best) {
        const otherExpected = anchors.filter((a) => a.id !== anchor.id && a.kind === "track" && a.indexValue === anchor.indexValue)
          .reduce((sum, a) => sum + (a.expectedMemberCount ?? 0), 0);
        const ownVisible = countOccurrences(text, anchor.indexValue) - otherExpected;
        if (ownVisible !== (anchor.expectedMemberCount ?? 0)) {
          if (state === 1) { state = 2; score = Math.min(85, score); }
          else if (state === 2) score = Math.min(score, 85);
          reasons.push(`索引数量不一致：应有 ${anchor.expectedMemberCount ?? 0} 处，当前归属可见 ${ownVisible} 处`);
        }
      }
      if (state !== anchor.state || score !== anchor.score) dirty = true;
      anchor.state = state;
      anchor.score = score;
      anchor.reasons = reasons;
      anchor.orphaned = state === 4;
      anchor.updatedAt = Date.now();
      if (state === 1 && best) {
        anchor.baselineText = text;
        anchor.baselineLine = best.line;
        anchor.shadow = captureShortShadow(text, best.line - 1, anchor.indexValue ?? "");
        dirty = true;
      }
    }
    if (dirty) { this.store.save(); this.changed.fire(); }
  }

  reconcileUri(uri: string): void {
    const document = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri);
    if (document) this.reconcileDocument(document);
  }

  /** User confirms the best current candidate; resets the baseline and count. */
  confirmAnchor(id: string): boolean {
    const snapshot = this.store.snapshot().anchors.find((item) => item.id === id);
    if (!snapshot || snapshot.bookmarkConflict) return false;
    const document = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === snapshot.documentUri);
    if (!document) return false;
    const text = document.getText();
    const candidates = recoverByShortShadow({
      kind: snapshot.kind, baselineText: snapshot.baselineText, baselineLine: snapshot.baselineLine,
      shadow: snapshot.shadow, ...(snapshot.indexValue ? { indexValue: snapshot.indexValue } : {}),
    }, text);
    const best = candidates[0];
    if (!best) return false;
    snapshot.baselineText = text;
    snapshot.baselineLine = best.line;
    snapshot.updatedAt = Date.now();
    snapshot.shadow = captureShortShadow(text, best.line - 1, snapshot.indexValue ?? "");
    if (snapshot.kind === "track" && snapshot.indexValue) {
      const otherExpected = this.store.forDocument(snapshot.documentUri)
        .filter((a) => a.id !== snapshot.id && a.kind === "track" && a.indexValue === snapshot.indexValue)
        .reduce((sum, a) => sum + (a.expectedMemberCount ?? 0), 0);
      snapshot.expectedMemberCount = Math.max(0, countOccurrences(text, snapshot.indexValue) - otherExpected);
    }
    snapshot.state = 1;
    snapshot.score = 100;
    snapshot.reasons = ["用户已确认并重置基线与成员计数"];
    snapshot.userConfirmed = true;
    snapshot.orphaned = false;
    this.store.upsert(snapshot);
    this.store.save();
    this.changed.fire();
    return true;
  }

  async revealAnchor(id: string): Promise<boolean> {
    const anchor = this.store.snapshot().anchors.find((item) => item.id === id);
    if (!anchor) return false;
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(anchor.documentUri));
    const editor = await vscode.window.showTextDocument(document);
    const line = Math.max(0, Math.min(anchor.baselineLine - 1, Math.max(0, document.lineCount - 1)));
    const position = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    return true;
  }

  /** Dynamic correction labels; custom names stay fixed, anonymous names use current line. */
  correctionLabels(document: vscode.TextDocument): Map<string, string> {
    const labels = new Map<string, string>();
    const anchors = this.store.forDocument(document.uri.toString()).filter((a) => a.kind === "correct");
    const counts = new Map<number, number>();
    for (const anchor of anchors) counts.set(anchor.baselineLine, (counts.get(anchor.baselineLine) ?? 0) + 1);
    const seen = new Map<number, number>();
    const lines = normalizeTextLines(document.getText());
    for (const anchor of anchors) {
      const occurrence = (seen.get(anchor.baselineLine) ?? 0) + 1;
      seen.set(anchor.baselineLine, occurrence);
      labels.set(anchor.id, correctionLabel(anchor.baselineLine, lines[anchor.baselineLine - 1] ?? "", {
        ...(anchor.customName ? { customName: anchor.customName } : {}), occurrence, occurrenceCount: counts.get(anchor.baselineLine) ?? 1,
      }));
    }
    return labels;
  }
}

function countLineBreaks(text: string, endOffset: number): number {
  let count = 0;
  for (let i = 0; i < endOffset && i < text.length; i++) if (text[i] === "\n") count++;
  return count;
}
