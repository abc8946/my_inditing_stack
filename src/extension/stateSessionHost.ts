import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { applyStateKernelCommand } from "../bridge/stateKernelCommands";
import type { CommitResult, StateRuntime } from "../kernel";
import { createStateCard } from "../projection/stateCard";
import { createStateFormalView } from "../projection/stateView";
import type { FormalView } from "../projection/formalView";
import type { KernelCommand } from "../ui/formal/bridge/kernelClient";
import type { QuickSuggestionCandidate } from "../quickSuggestions/query";
import type { QuickSuggestion } from "../quickSuggestions/store";
import type { HostToWebviewMessage } from "./messages";
import type { UiProfile } from "./workspaceUiConfig";
import { moveActiveLineInEditor, moveTargetCursorInEditor } from "./activeLineMove";
import {
  DecorativePreview,
  type DecorativePreviewSnapshot,
} from "./decorativePreview";
import { TargetEditorTracker } from "./targetEditorTracker";

interface WebviewMessage {
  type?: unknown;
  command?: unknown;
  direction?: unknown;
  select?: unknown;
  profile?: unknown;
  focused?: unknown;
  requestId?: unknown;
  raw?: unknown;
  tones?: unknown;
  source?: unknown;
  target?: unknown;
  id?: unknown;
  row?: unknown;
  x?: unknown;
  color?: unknown;
}

export interface StateSessionHostOptions {
  /** JSONL file appended after every command for debugging / scenario E2E. */
  stateCardPath?: string;
  /** Persist V12 novice/advanced layout when the webview asks for a switch. */
  onProfileChange?: (profile: UiProfile) => void;
  /** Persist alias bubble/default changes back into the workspace UI config. */
  onAliasStateChange?: (state: {
    aliasDefaults: Record<string, string>;
    pinnedAliases: string[];
  }) => void;
  onBubbleStateChange?: (state: {
    bubbleLayout: Record<string, { row: 0 | 1 | 2; x: number; color?: string }>;
    implicitMatchesEnabled: boolean;
    highMissAutoReplaceEnabled: boolean;
  }) => void;
  onBubbleEntryEnabledChange?: (identity: string, enabled: boolean) => void;
  /** Show a read-only decoration preview in the target editor (default false). */
  decorativePreview?: boolean;
  /** Called after the target editor accepted a commit (including R/C directives). */
  onCommitted?: (commit: CommitResult) => void;
  queryQuickSuggestions?: (raw: string, tones?: number[]) => QuickSuggestionCandidate[] | Promise<QuickSuggestionCandidate[]>;
  captureQuickSuggestion?: (source: string, target: string) => void;
  getQuickSuggestions?: () => QuickSuggestion[];
  onShortcutGroupsChange?: (state: import("../kernel/shortcutGroups").ShortcutGroupsState) => void;
  onGlobalPreferencesChange?: (patch: { voice?: { enabled?: boolean; punctuation?: string; numbers?: string }; quickCaptureEnabled?: boolean }) => void;
  moveQuickSuggestion?: (id: string, placement: { row: 0 | 1 | 2; x?: number; color?: string }) => boolean;
  restoreQuickSuggestion?: (id: string) => boolean;
  trashQuickSuggestion?: (id: string) => boolean;
}

/**
 * Parallel host bridge for the new StateRuntime. It owns the same webview
 * message and commit-transaction shape as FormalSessionHost so the existing
 * formal UI can be switched later without visual changes.
 */
export class StateSessionHost implements vscode.Disposable {
  private view: vscode.WebviewView | null = null;
  private ready = false;
  private revision = 0;
  private commandQueue: Promise<void> = Promise.resolve();
  private queuedCommit: KernelCommand | null = null;
  private viewDisposables: vscode.Disposable[] = [];
  private stateCardSequence = 0;
  private preview: DecorativePreview | null = null;
  private previewFocused = false;
  private viewVisible = false;

  constructor(
    readonly runtime: StateRuntime,
    private readonly targetTracker: TargetEditorTracker,
    private readonly options: StateSessionHostOptions = {},
  ) {
    if (options.decorativePreview === true) {
      this.enableDecorativePreview();
    }
  }

  attachView(view: vscode.WebviewView): void {
    this.disposeView();
    this.view = view;
    this.ready = false;
    this.previewFocused = false;
    this.viewVisible = view.visible !== false;

    this.viewDisposables.push(
      view.webview.onDidReceiveMessage((message: unknown) => {
        void this.handleMessage(message);
      }),
      view.onDidDispose(() => {
        if (this.view === view) {
          this.disposeView();
        }
      }),
    );
    if (typeof view.onDidChangeVisibility === "function") {
      this.viewDisposables.push(
        view.onDidChangeVisibility(() => {
          this.viewVisible = view.visible;
          this.updateDecorativePreview();
        }),
      );
    }
    this.updateDecorativePreview();
  }

  buildView(): FormalView {
    return createStateFormalView(this.runtime, this.revision);
  }

  /** Runtime was changed outside a webview command (for example config reload). */
  notify(): void {
    this.revision += 1;
    this.postView();
    this.updateDecorativePreview();
    this.writeStateCard("external");
  }

  dispose(): void {
    this.disposeView();
    this.preview?.dispose();
    this.preview = null;
  }

  private disposeView(): void {
    for (const disposable of this.viewDisposables) {
      disposable.dispose();
    }
    this.viewDisposables.length = 0;
    this.view = null;
    this.ready = false;
    this.previewFocused = false;
    this.viewVisible = false;
    this.updateDecorativePreview();
  }

  /** Toggle the optional decoration preview when its configuration changes. */
  setDecorativePreviewEnabled(enabled: boolean): void {
    if (enabled) {
      this.enableDecorativePreview();
    } else {
      this.preview?.dispose();
      this.preview = null;
    }
    this.updateDecorativePreview();
  }

  /** Stable diagnostic view used by host-level tests. */
  getDecorativePreviewSnapshot(): DecorativePreviewSnapshot {
    return (
      this.preview?.snapshot ?? {
        enabled: false,
        focused: this.previewFocused,
        viewVisible: this.viewVisible,
        visible: false,
        kind: null,
        text: "",
      }
    );
  }

  private enableDecorativePreview(): void {
    if (this.preview) {
      return;
    }
    this.preview = new DecorativePreview(this.runtime, this.targetTracker);
    this.preview.setEnabled(true);
  }

  private updateDecorativePreview(): void {
    if (!this.preview) {
      return;
    }
    this.preview.setFocused(this.previewFocused);
    this.preview.setViewVisible(this.viewVisible);
    this.preview.refresh();
  }

  /** Public entry used by the webview and by host smoke tests. */
  receiveMessage(input: unknown): void {
    this.handleMessage(input);
  }

  private async handleMessage(input: unknown): Promise<void> {
    if (!input || typeof input !== "object") {
      return;
    }
    const message = input as WebviewMessage;
    if (message.type === "ready") {
      this.ready = true;
      this.previewFocused = message.focused === true;
      this.postView();
      this.postQuickSuggestions();
      this.updateDecorativePreview();
      this.writeStateCard("ready");
      return;
    }
    if (message.type === "preview-focus") {
      this.previewFocused = message.focused === true;
      this.updateDecorativePreview();
      return;
    }
    if (message.type === "copy-state-card") {
      void this.copyStateCardToClipboard();
      return;
    }
    if (message.type === "quick-suggestions-query" && typeof message.requestId === "number" && typeof message.raw === "string") {
      let candidates: QuickSuggestionCandidate[] = [];
      let error: string | undefined;
      try {
        const tones = Array.isArray(message.tones) ? message.tones.filter((tone): tone is number => Number.isInteger(tone) && tone >= 1 && tone <= 5) : undefined;
        candidates = (await this.options.queryQuickSuggestions?.(message.raw, tones)) ?? [];
      } catch (caught) { error = caught instanceof Error ? caught.message : String(caught); }
      void this.view?.webview.postMessage({ type: "quick-suggestions-result", requestId: message.requestId, candidates, ...(error ? { error } : {}) });
      return;
    }
    if (message.type === "quick-suggestions-capture" && typeof message.source === "string" && typeof message.target === "string") {
      this.options.captureQuickSuggestion?.(message.source, message.target);
      return;
    }
    if (message.type === "quick-suggestions-move" && typeof message.id === "string" && (message.row === 0 || message.row === 1 || message.row === 2)) {
      this.options.moveQuickSuggestion?.(message.id, { row: message.row, ...(typeof message.x === "number" ? { x: message.x } : {}), ...(typeof message.color === "string" ? { color: message.color } : {}) });
      this.postQuickSuggestions();
      return;
    }
    if (message.type === "quick-suggestions-restore" && typeof message.id === "string") {
      this.options.restoreQuickSuggestion?.(message.id);
      this.postQuickSuggestions();
      return;
    }
    if (message.type === "quick-suggestions-trash" && typeof message.id === "string") {
      this.options.trashQuickSuggestion?.(message.id);
      this.postQuickSuggestions();
      return;
    }
    if (message.type === "move-active-line") {
      if (message.direction === -1 || message.direction === 1) {
        void this.moveActiveLine(message.direction);
      }
      return;
    }
    if (message.type === "move-target-cursor") {
      if (message.direction === -1 || message.direction === 1) {
        void this.moveTargetCursor(message.direction, message.select === true);
      }
      return;
    }
    if (message.type === "set-ui-profile") {
    if (message.profile === "novice" || message.profile === "novice-full" || message.profile === "advanced") {
        this.options.onProfileChange?.(message.profile);
      }
      return;
    }
    if (message.type === "save-global-preferences") {
      const prefsMessage = message as unknown as { voice?: unknown; quickCaptureEnabled?: unknown };
      const patch: { voice?: { enabled?: boolean; punctuation?: string; numbers?: string }; quickCaptureEnabled?: boolean } = {};
      if (prefsMessage.voice && typeof prefsMessage.voice === "object") {
        const v = prefsMessage.voice as Record<string, unknown>;
        patch.voice = { ...(typeof v.enabled === "boolean" ? { enabled: v.enabled } : {}), ...(typeof v.punctuation === "string" ? { punctuation: v.punctuation } : {}), ...(typeof v.numbers === "string" ? { numbers: v.numbers } : {}) };
      }
      if (typeof prefsMessage.quickCaptureEnabled === "boolean") patch.quickCaptureEnabled = prefsMessage.quickCaptureEnabled;
      if (patch.voice || patch.quickCaptureEnabled !== undefined) this.options.onGlobalPreferencesChange?.(patch);
      return;
    }
    if (message.type !== "command") {
      return;
    }
    if (
      !message.command ||
      typeof message.command !== "object" ||
      typeof (message.command as { type?: unknown }).type !== "string"
    ) {
      return;
    }
    const command = message.command as KernelCommand;

    if (command.type === "press-enter" && this.willCommit()) {
      if (this.queuedCommit !== null || this.runtime.commitPending) {
        this.postError("正在提交，已忽略重复提交。");
        return;
      }
      this.queuedCommit = command;
      this.enqueue(command, true);
      return;
    }

    this.enqueue(command);
  }

  private async moveActiveLine(direction: -1 | 1): Promise<void> {
    try {
      const result = await moveActiveLineInEditor(this.targetTracker, direction);
      if (result.reason === "no-target") {
        this.postError("没有可移动当前行的目标编辑器。");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.postError(`移动当前行失败：${message}`);
    }
  }

  private async moveTargetCursor(direction: -1 | 1, select: boolean): Promise<void> {
    try {
      const result = await moveTargetCursorInEditor(this.targetTracker, direction, select);
      if (result.reason === "no-target") {
        this.postError("没有可移动光标的目标编辑器。");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.postError(`移动目标编辑器光标失败：${message}`);
    }
  }

  /** Push the complete user-owned quick-suggestion bubble list to the Webview. */
  postQuickSuggestions(): void {
    const entries = this.options.getQuickSuggestions?.() ?? [];
    void this.view?.webview.postMessage({ type: "quick-suggestions-state", entries });
  }

  private enqueue(command: KernelCommand, releaseQueuedCommit = false): void {
    this.commandQueue = this.commandQueue
      .then(() => this.dispatch(command))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`文本创作输入栈：${message}`);
        this.postError(message);
      })
      .finally(() => {
        if (releaseQueuedCommit) {
          this.queuedCommit = null;
        }
      });
  }

  private async dispatch(command: KernelCommand): Promise<void> {
    if (command.type === "press-enter" && this.willCommit()) {
      await this.dispatchCommit();
      this.writeStateCard(command.type);
      return;
    }

    try {
      applyStateKernelCommand(this.runtime, command);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`文本创作输入栈：${message}`);
      this.postError(message);
      this.writeStateCard(`${command.type}:error`);
      return;
    }

    if (
      command.type === "cycle-alias-default" ||
      command.type === "set-alias-default" ||
      command.type === "cycle-default-pronoun" ||
      command.type === "set-pinned-aliases"
    ) {
      this.options.onAliasStateChange?.({
        aliasDefaults: { ...this.runtime.settings.aliasDefaults },
        pinnedAliases: [...this.runtime.settings.pinnedAliases],
      });
    }
    if (command.type === "set-shortcut-groups" || command.type === "cycle-shortcut-group") {
      this.options.onShortcutGroupsChange?.(this.runtime.settings.shortcutGroups);
    }
    if (
      command.type === "set-bubble-layout" ||
      command.type === "set-implicit-matches-enabled" ||
      command.type === "set-high-miss-auto-replace-enabled"
    ) {
      this.options.onBubbleStateChange?.({
        bubbleLayout: { ...this.runtime.settings.bubbleLayout },
        implicitMatchesEnabled: this.runtime.settings.implicitMatchesEnabled,
        highMissAutoReplaceEnabled:
          this.runtime.settings.highMissAutoReplaceEnabled,
      });
    }
    if (command.type === "set-bubble-entry-enabled") {
      this.options.onBubbleEntryEnabledChange?.(command.identity, command.enabled);
    }

    this.revision += 1;
    this.postView();
    this.updateDecorativePreview();
    this.writeStateCard(command.type);
  }

  /**
   * Append a full runtime state card for every command. The file is JSONL so
   * the user can send it directly and scenario E2E can replay the timeline.
   */
  private writeStateCard(commandType: string): void {
    const configured = this.options.stateCardPath;
    if (!configured) {
      return;
    }
    const target = this.resolveStateCardPath(configured);
    if (!target) {
      return;
    }
    this.stateCardSequence += 1;
    const card = {
      seq: this.stateCardSequence,
      at: new Date().toISOString(),
      command: commandType,
      revision: this.revision,
      kernel: "next",
      ...createStateCard(this.runtime),
    };
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.appendFileSync(target, `${JSON.stringify(card)}\n`, "utf8");
    } catch (error) {
      console.warn("输入栈状态卡片写入失败", error);
    }
  }

  private resolveStateCardPath(configured: string): string | null {
    if (path.isAbsolute(configured)) {
      return configured;
    }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (folder) {
      return path.join(folder.uri.fsPath, configured);
    }
    const document = vscode.window.activeTextEditor?.document;
    if (document && !document.isUntitled) {
      return path.join(path.dirname(document.uri.fsPath), configured);
    }
    if (vscode.workspace.workspaceFolders !== undefined) {
      // No folder/editor yet: keep the path relative to the extension host cwd
      // so the next write still lands somewhere predictable.
      return path.join(process.cwd(), configured);
    }
    return null;
  }

  private async dispatchCommit(): Promise<void> {
    const target = this.targetTracker.resolve();
    if (!target) {
      const message = "没有可用的目标编辑器；输入帧已保留，请先打开一个文本编辑器。";
      void vscode.window.showWarningMessage(`文本创作输入栈：${message}`);
      this.postError(message);
      return;
    }

    const commit = this.runtime.beginEnterCommit();
    if (!commit) {
      this.postError("正在提交，已忽略重复提交。");
      return;
    }
    // The real write is now in flight: hide the decorative echo before the
    // document starts changing, so text is never visually doubled.
    this.updateDecorativePreview();

    let committed = false;
    try {
      committed = await this.targetTracker.commit(commit.insertedText);
    } catch {
      committed = false;
    }

    if (committed) {
      try { this.options.onCommitted?.(commit); } catch (error) { console.warn("提交后的追踪登记失败", error); }
      this.runtime.finishCommit();
      this.revision += 1;
      this.postView();
      this.updateDecorativePreview();
      return;
    }

    this.runtime.cancelCommit();
    this.updateDecorativePreview();
    const message = "提交失败：目标编辑器不可用或编辑被拒绝；输入帧已保留。";
    void vscode.window.showErrorMessage(`文本创作输入栈：${message}`);
    this.postError(message);
  }

  private willCommit(): boolean {
    // Clean tail commits in one Enter from either E or T, and an empty frame
    // commits as a line break. High-miss fence/window Enter is not a commit.
    // Keep commitPending out of this predicate so a duplicate Enter still goes
    // through dispatchCommit() and reports the existing "already committing"
    // guard.
    const [selectionStart, selectionEnd] = this.runtime.getSelectionRange();
    return (
      selectionStart === selectionEnd &&
      this.runtime.cursor === this.runtime.text.length &&
      this.runtime.activeFence === null
    );
  }

  private postView(): void {
    if (!this.view || !this.ready) {
      return;
    }
    const message: HostToWebviewMessage = {
      type: "view",
      view: this.buildView(),
    };
    void this.view.webview.postMessage(message);
  }

  /**
   * Copy through the VS Code clipboard API. The Webview iframe usually cannot
   * write the system clipboard (navigator.clipboard / execCommand fail there),
   * so the host is the authoritative path for this debug action.
   */
  private async copyStateCardToClipboard(): Promise<void> {
    try {
      const text = JSON.stringify(
        {
          at: new Date().toISOString(),
          kernel: "next",
          ...createStateCard(this.runtime),
        },
        null,
        2,
      );
      await vscode.env.clipboard.writeText(text);
      await this.view?.webview.postMessage({
        type: "state-card-copied",
        ok: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.view?.webview.postMessage({
        type: "state-card-copied",
        ok: false,
        error: message,
      });
    }
  }

  private postError(text: string): void {
    if (!this.view || !this.ready) {
      return;
    }
    const message: HostToWebviewMessage = { type: "error", message: text };
    void this.view.webview.postMessage(message);
  }
}
