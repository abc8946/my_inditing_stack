import { buildEditorModel } from "../../projection/editorModel";
import type { FormalView } from "../../projection/formalView";
import type { CandidateQueueRow, ReplacementMatch } from "../../kernel";
import { QUICK_SYMBOL_KEYS, type QuickSymbolKey } from "../../kernel/quickSymbols";
import { shortcutGroupName, shortcutGroupQueue, type ShortcutGroupsState } from "../../kernel/shortcutGroups";
import Sortable from "sortablejs";
import type { KernelClient, KernelCommand } from "./bridge/kernelClient";
import { EditorSurface } from "./editor/editorSurface";
import type { TextSelection } from "./editor/selection";
import "./styles/v12.css";

function selectionFromState(view: FormalView): TextSelection {
  const { cursor, selectionAnchor } = view.state;
  if (selectionAnchor === null || selectionAnchor === cursor) {
    return { start: cursor, end: cursor, focusAtStart: false };
  }
  if (selectionAnchor < cursor) {
    return { start: selectionAnchor, end: cursor, focusAtStart: false };
  }
  return { start: cursor, end: selectionAnchor, focusAtStart: true };
}

function sameSelection(left: TextSelection, right: TextSelection): boolean {
  if (left.start !== right.start || left.end !== right.end) {
    return false;
  }
  return left.start === left.end || left.focusAtStart === right.focusAtStart;
}

function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]!);
}

function hasVsCodeApi(): boolean {
  const api = (window as Window & { acquireVsCodeApi?: unknown }).acquireVsCodeApi;
  return typeof api === "function";
}

type LayoutMode = "novice" | "novice-full" | "advanced";
type ModalKind = "help" | "more" | null;

export interface V12MountOptions {
  layout?: LayoutMode;
  showDevBar?: boolean;
  preferences?: { voice?: { enabled?: boolean; punctuation?: "keep" | "clear"; numbers?: "keep" | "chinese" }; quickCaptureEnabled?: boolean | null; legacyVoiceImport?: boolean; legacyCaptureImport?: boolean };
}

/**
 * V12 formal UI (CONTRACT_V2 §9.9 + UI_V12_SPEC).
 *
 * This is the production-shell port of the reviewed interactive prototype,
 * backed by KernelClient commands and FormalView projections. It is mounted
 * explicitly while the legacy FormalUi remains available for comparison and
 * test migration: `?ui=v12` or mountV12Ui().
 */
export class V12FormalUi {
  readonly ready: Promise<void>;
  private readonly appEl: HTMLElement;
  private readonly topEl: HTMLElement;
  private readonly editorHost: HTMLElement;
  private readonly bottomEl: HTMLElement;
  private readonly candidatePane: HTMLElement;
  private readonly functionPane: HTMLElement;
  private readonly modalRoot: HTMLElement;
  private readonly devBar: HTMLElement | null;
  private readonly toastEl: HTMLElement | null;
  private readonly editor: EditorSurface;
  private readonly hintEl: HTMLElement;
  private readonly unsubscribe: () => void;
  private unsubscribeQuick: () => void = () => {};
  private quickEntries: import("../../quickSuggestions/store").QuickSuggestion[] = [];
  private readonly document: Document;

  private currentView: FormalView | null = null;
  private currentRevision = -1;
  private composing = false;
  private quickBeforeComposition: { text: string; start: number; end: number } | null = null;
  private quickPopup: HTMLElement | null = null;
  private quickActive: { raw: string; start: number; end: number } | null = null;
  private quickCandidates: readonly import("../../quickSuggestions/query").QuickSuggestionCandidate[] = [];
  private quickPage = 0;
  /** User-controlled auto-capture switch for quick suggestions (default on). */
  private quickCaptureEnabled = true;
  private quickMenuOpen = false;
  private voiceMenuOpen = false;
  private voiceSettings: { enabled: boolean; punctuation: "keep" | "clear"; numbers: "keep" | "chinese" } = { enabled: false, punctuation: "keep", numbers: "keep" };
  private static readonly QUICK_PAGE_SIZE = 4;
  private quickSequence = 0;
  private pendingNativeText: string | null = null;
  private pendingNativeAdjustment = false;
  private pendingMousePressPosition: number | null = null;
  private disposed = false;
  private layout: LayoutMode;
  private modal: ModalKind = null;
  private hoveredMatchId: string | null = null;
  private replacePanelOpen = false;
  private pendingReplaceFocusIndex: number | null = null;
  private pendingSegFocus: "edit" | "error" | null = null;
  private pendingAliasFocusKey: string | null = null;
  private bubbleFolderOpen = false;
  private quickFolderOpen = false;
  private groupFolderOpen = false;
  private bubbleLayerActive = false;
  private bubbleLayerKey: string | null = null;
  private aliasSettingsKey: string | null = null;
  private aliasSettingsReturnKey: string | null = null;
  private ctrlHintHeld = false;
  private ctrlHintBar: HTMLElement | null = null;
  private aliasSortable: Sortable | null = null;
  private aliasJustDragged = false;
  private contextMenuEl: HTMLElement | null = null;
  private contextMenuSignature: string | null = null;
  private bubbleDrag: {
    pointerId: number;
    identity: string;
    startX: number;
    startY: number;
    originX: number;
    originRow: number;
    node: HTMLElement;
    moved: boolean;
  } | null = null;
  private suppressBubbleClick = false;
  private groupDrag: {
    pointerId: number; id: string; node: HTMLElement; fromFolder: boolean;
    startX: number; startY: number; originX: number; offsetX: number; moved: boolean;
  } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly client: KernelClient,
    options: V12MountOptions = {},
  ) {
    this.document = root.ownerDocument;
    const initialLayout = options.layout ?? "novice";
    let legacyVoiceRaw: string | null = null;
    let legacyCaptureRaw: string | null = null;
    try {
      legacyCaptureRaw = this.document.defaultView?.localStorage.getItem("v12.quickCaptureEnabled") ?? null;
      const storedCapture = typeof options.preferences?.quickCaptureEnabled === "boolean" ? String(options.preferences.quickCaptureEnabled) : legacyCaptureRaw;
      // Simple novice starts conservative: explicit opt-in before remembering.
      this.quickCaptureEnabled = storedCapture === null ? initialLayout === "advanced" : storedCapture !== "false";
    } catch { this.quickCaptureEnabled = true; }
    try {
      legacyVoiceRaw = this.document.defaultView?.localStorage.getItem("v12.voiceSuite") ?? null;
      const saved = (options.preferences?.voice ?? JSON.parse(legacyVoiceRaw ?? "null")) as Partial<typeof this.voiceSettings> | null;
      if (saved && typeof saved === "object") {
        this.voiceSettings.enabled = saved.enabled === true;
        if (saved.punctuation === "keep" || saved.punctuation === "clear") this.voiceSettings.punctuation = saved.punctuation;
        if (saved.numbers === "keep" || saved.numbers === "chinese") this.voiceSettings.numbers = saved.numbers;
      }
    } catch { /* defaults */ }
    // One-time import of old Webview preferences. Absence of an old value is not treated as a preference.
    if (options.preferences?.legacyVoiceImport && legacyVoiceRaw !== null) this.client.saveGlobalPreferences?.({ voice: { ...this.voiceSettings } });
    if (options.preferences?.legacyCaptureImport && typeof options.preferences.quickCaptureEnabled !== "boolean" && legacyCaptureRaw !== null) this.client.saveGlobalPreferences?.({ quickCaptureEnabled: this.quickCaptureEnabled });
    this.layout = initialLayout;
    this.root.classList.add("formal-root", "v12-root");
    if (hasVsCodeApi()) {
      this.root.classList.add("v12-embedded");
    }
    this.root.replaceChildren();

    this.devBar = options.showDevBar
      ? this.document.createElement("div")
      : null;
    if (this.devBar) {
      this.devBar.className = "v12-devbar";
      this.root.append(this.devBar);
    }
    this.toastEl = null;

    this.appEl = this.document.createElement("div");
    this.appEl.className = "app novice";
    this.appEl.setAttribute("aria-label", "文本创作输入栈");
    this.root.append(this.appEl);

    this.topEl = this.document.createElement("div");
    this.topEl.className = "app-top hint-bar";
    this.topEl.innerHTML =
      '<span class="hint-prefix">提示</span><span class="top-note"><b>Ctrl</b> 临时按词移动 · <b>Shift</b> 逐字选择 · <b>Enter</b> 写入编辑器 · <b>Alt+↑/↓</b> 移动外部编辑器当前行 · <b>F4 / F7</b> 可替换候选项</span>';
    this.appEl.append(this.topEl);

    this.editorHost = this.document.createElement("div");
    this.editorHost.className = "app-editor v12-editor-host";
    this.appEl.append(this.editorHost);
    this.editor = new EditorSurface(this.editorHost, "horizontal");
    this.hintEl = this.document.createElement("div");
    this.hintEl.className = "v12-inline-hint-float";
    this.hintEl.hidden = true;
    this.editorHost.append(this.hintEl);

    this.bottomEl = this.document.createElement("div");
    this.bottomEl.className = "bottom-row";
    this.candidatePane = this.document.createElement("div");
    this.candidatePane.className = "cand-pane";
    this.candidatePane.setAttribute("aria-label", "候选区");
    this.candidatePane.tabIndex = -1;
    this.functionPane = this.document.createElement("div");
    this.functionPane.className = "fn-pane";
    this.functionPane.setAttribute("aria-label", "功能面板");
    this.bottomEl.append(this.candidatePane, this.functionPane);
    this.appEl.append(this.bottomEl);

    this.modalRoot = this.document.createElement("div");
    this.root.append(this.modalRoot);
    this.contextMenuEl = this.document.createElement("div");
    this.contextMenuEl.className = "v12-context-menu";
    this.contextMenuEl.hidden = true;
    this.contextMenuEl.setAttribute("role", "menu");
    this.appEl.append(this.contextMenuEl);

    this.bindInputEvents();
    this.root.addEventListener("click", this.handleRootClick);
    this.root.addEventListener("keydown", this.handleRootKeyDown);
    this.root.addEventListener("contextmenu", this.handleContextMenu);
    this.root.addEventListener("pointerdown", this.handleRootPointerDown);
    this.root.addEventListener("pointermove", this.handleRootPointerMove);
    this.root.addEventListener("pointerup", this.handleRootPointerUp);
    this.root.addEventListener("pointercancel", this.handleRootPointerUp);
    this.root.addEventListener("focusin", this.handleRootFocusIn);
    this.document.addEventListener("mousedown", this.handleDocumentMouseDown, true);
    this.document.addEventListener("keydown", this.handleGlobalKeyDown, true);
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("keydown", this.handleCtrlHintKeyDown, true);
    window.addEventListener("keyup", this.handleCtrlHintKeyUp, true);
    window.addEventListener("blur", this.handleCtrlHintBlur);
    this.document.addEventListener("visibilitychange", this.handleCtrlHintVisibility);
    this.unsubscribe = this.client.subscribe((view) => this.handleView(view));
    if (this.client.subscribeQuickSuggestions) {
      this.unsubscribeQuick = this.client.subscribeQuickSuggestions((entries) => {
        this.quickEntries = entries;
        const view = this.currentView;
        if (view) this.renderFunctionPane(view);
      });
    }
    this.ready = this.attach();
  }

  private async attach(): Promise<void> {
    try {
      const initial = await this.client.getInitialView();
      this.handleView(initial);
      this.applyVoiceSuite(false);
    } catch (error) {
      console.error("无法读取输入栈初始状态", error);
    }
    this.editor.focusEditor();
    this.refreshHint();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribe();
    this.unsubscribeQuick();
    this.root.removeEventListener("click", this.handleRootClick);
    this.root.removeEventListener("keydown", this.handleRootKeyDown);
    this.root.removeEventListener("contextmenu", this.handleContextMenu);
    this.root.removeEventListener("pointerdown", this.handleRootPointerDown);
    this.root.removeEventListener("pointermove", this.handleRootPointerMove);
    this.root.removeEventListener("pointerup", this.handleRootPointerUp);
    this.root.removeEventListener("pointercancel", this.handleRootPointerUp);
    this.root.removeEventListener("focusin", this.handleRootFocusIn);
    window.removeEventListener("keydown", this.handleCtrlHintKeyDown, true);
    window.removeEventListener("keyup", this.handleCtrlHintKeyUp, true);
    window.removeEventListener("blur", this.handleCtrlHintBlur);
    this.document.removeEventListener("visibilitychange", this.handleCtrlHintVisibility);
    this.clearCtrlHint();
    this.document.removeEventListener("mousedown", this.handleDocumentMouseDown, true);
    this.document.removeEventListener("keydown", this.handleGlobalKeyDown, true);
    window.removeEventListener("resize", this.handleResize);
    this.document.removeEventListener("selectionchange", this.handleSelectionChange);
    this.aliasSortable?.destroy();
    this.aliasSortable = null;
    this.editor.dispose();
    this.root.replaceChildren();
  }

  /** Guided and advanced share the full template; simple novice is the compact beginner path. */
  private isFullLayout(): boolean {
    return this.layout === "advanced" || this.layout === "novice-full";
  }

  private isGuidedLayout(): boolean {
    return this.layout === "novice-full";
  }

  setLayout(layout: LayoutMode): void {
    if (this.layout === layout) {
      return;
    }
    this.quickMenuOpen = false;
    this.voiceMenuOpen = false;
    this.bubbleLayerActive = false;
    this.aliasSettingsKey = null;
    this.hideQuickSuggestions();
    this.layout = layout;
    if (this.currentView) {
      this.renderChrome(this.currentView);
    }
    this.editor.focusEditor();
  }

  private dispatch(command: KernelCommand): void {
    if (!this.disposed) {
      this.client.send(command);
    }
  }

  private bindInputEvents(): void {
    const content = this.editor.content;
    content.addEventListener("compositionstart", this.handleCompositionStart);
    content.addEventListener("compositionupdate", this.handleCompositionUpdate);
    content.addEventListener("compositionend", this.handleCompositionEnd);
    content.addEventListener("input", this.handleInput);
    content.addEventListener("keydown", this.handleKeyDown);
    content.addEventListener("paste", this.handlePaste);
    content.addEventListener("beforeinput", this.handleBeforeInput);
    content.addEventListener("mousedown", this.handleMouseDown);
    content.addEventListener("mouseup", this.handleMouseUp);
    content.addEventListener("mousemove", this.handleMouseMove);
    content.addEventListener("mouseleave", this.handleMouseLeave);
    this.document.addEventListener("selectionchange", this.handleSelectionChange);
  }

  private handleView(view: FormalView): void {
    if (this.disposed) {
      return;
    }
    if (view.revision < this.currentRevision) {
      return;
    }
    if (
      this.pendingNativeText !== null &&
      view.state.text !== this.pendingNativeText &&
      !this.pendingNativeAdjustment
    ) {
      return;
    }
    this.pendingNativeText = null;
    this.pendingNativeAdjustment = false;
    this.currentRevision = view.revision;
    this.currentView = view;
    // Disappearance or mutation of the target invalidates an open menu.
    // A right-click's own selection sync is harmless and must not dismiss it.
    if (this.contextMenuEl && !this.contextMenuEl.hidden && this.contextMenuSignature !== null) {
      const menuMatchId = this.contextMenuEl.dataset.matchId ?? "";
      const current = view.state.matches.find((match) => match.id === menuMatchId);
      if (!current || this.contextMenuSignatureFor(current) !== this.contextMenuSignature) {
        this.closeContextMenu();
      }
    }
    const model = buildEditorModel(view);
    this.editor.render(model, selectionFromState(view));
    this.renderChrome(view);
    this.refreshHint();
    this.restoreReplacePanelFocus();
    this.restorePendingSegFocus();
    this.restorePendingAliasFocus();
  }

  private focusRow(view: FormalView): CandidateQueueRow | null {
    return (
      (view.queue ?? []).find(
        (row) => row.match.id === view.state.focusMatchId,
      ) ?? null
    );
  }

  /** Candidate queue never shows a target identical to the current match text. */
  private visibleCandidates(
    row: CandidateQueueRow,
  ): Array<{ text: string; index: number }> {
    return row.candidates
      .map((text, index) => ({ text, index }))
      .filter((candidate) => candidate.text !== row.match.text);
  }

  private hintInfoForRow(
    view: FormalView,
    row: CandidateQueueRow,
  ): { row: CandidateQueueRow; index: number; target: string } | null {
    const first = this.visibleCandidates(row)[0];
    if (!first) {
      return null;
    }
    return { row, index: first.index, target: first.text };
  }

  /** Current-hit summary always belongs to the focused match, not hover. */
  private focusedHintInfo(
    view: FormalView,
  ): { row: CandidateQueueRow; index: number; target: string } | null {
    const row = this.focusRow(view);
    return row ? this.hintInfoForRow(view, row) : null;
  }

  /**
   * Display hint: hover previews a match when the pointer is over one,
   * otherwise it shows the focused match. Hover never changes focus.
   */
  private hintInfo(
    view: FormalView,
  ): { row: CandidateQueueRow; index: number; target: string } | null {
    if (this.hoveredMatchId) {
      let hoveredRow =
        (view.queue ?? []).find(
          (row) => row.match.id === this.hoveredMatchId,
        ) ?? null;
      if (hoveredRow) {
        const hoveredHint = this.hintInfoForRow(view, hoveredRow);
        if (hoveredHint) {
          return hoveredHint;
        }
      }
    }
    return this.focusedHintInfo(view);
  }

  private shortcutItems(view: FormalView, customOnly = false): Array<{ key: QuickSymbolKey; text: string }> {
    const symbols = view.state.quickSymbols ?? {};
    const custom = new Set(view.state.quickSymbolCustomKeys ?? []);
    return QUICK_SYMBOL_KEYS.flatMap((key) => {
      const text = symbols[key];
      return typeof text === "string" && text.length > 0 && (!customOnly || custom.has(key)) ? [{ key, text }] : [];
    });
  }

  /** Config-derived shortcut bubbles: read-only, click-to-insert, not part of user bubble storage. */
  private renderShortcutTray(view: FormalView): void {
    this.functionPane.querySelector(".v12-shortcut-tray")?.remove();
    if (!this.isFullLayout()) return;
    // Persistent kaomoji bubbles cover only user-configured overrides.
    const items = this.shortcutItems(view, true);
    if (items.length === 0) return;
    const tray = this.document.createElement("div");
    tray.className = "v12-shortcut-tray";
    tray.setAttribute("role", "toolbar");
    tray.setAttribute("aria-label", "快捷键气泡");
    tray.style.cssText = "position:absolute;left:8px;right:8px;bottom:1px;height:22px;z-index:8;display:flex;align-items:center;gap:5px;overflow-x:auto;overflow-y:hidden;white-space:nowrap;scrollbar-width:thin;pointer-events:auto";
    const lead = this.document.createElement("span");
    lead.className = "v12-shortcut-tray-label";
    lead.textContent = "⌨";
    lead.title = "快捷键气泡：点击与按对应 Ctrl 组合键相同";
    lead.style.cssText = "flex:none;color:#aaa2e8;font-size:10px;margin-right:1px";
    tray.appendChild(lead);
    for (const item of items) {
      const bubble = this.document.createElement("button");
      bubble.type = "button";
      bubble.tabIndex = -1;
      bubble.className = "v12-shortcut-bubble";
      bubble.dataset.shortcutKey = item.key;
      bubble.dataset.shortcutText = item.text;
      const visibleText = item.text.replace(/\r\n?/g, "↵").replace(/\n/g, "↵").replace(/\t/g, "⇥");
      // The leading key label is enough; Ctrl and separator arrows only wasted space.
      bubble.textContent = `${item.key} ${visibleText}`;
      bubble.title = `Ctrl+${item.key} 插入：${item.text}`;
      bubble.setAttribute("aria-label", `Ctrl+${item.key} 插入 ${item.text}`);
      bubble.style.cssText = "flex:none;height:20px;display:inline-flex;align-items:center;padding:0 7px;border:1px solid rgba(164,154,232,.66);border-radius:5px;background:rgba(128,112,214,.12);color:#d7d0ff;font:11px/18px system-ui,'Microsoft YaHei UI',sans-serif;white-space:nowrap;cursor:pointer";
      bubble.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.dispatch({ type: "insert-text", text: item.text });
        this.editor.focusEditor();
      });
      tray.appendChild(bubble);
    }
    this.functionPane.appendChild(tray);
  }

  /** Shortcut bubbles are ordinary capsule bubbles occupying the same three rows. */
  private renderShortcutBubbles(panel: HTMLElement, view: FormalView): void {
    panel.querySelectorAll(".v12-shortcut-layer").forEach((node) => node.remove());
    if (!this.isFullLayout()) return;
    if (view.state.shortcutGroups) { this.renderShortcutGroupBubbles(panel, view, view.state.shortcutGroups); return; }
    // Persistent kaomoji bubbles cover only user-configured overrides.
    const items = this.shortcutItems(view, true);
    if (items.length === 0) return;
    const layer = this.document.createElement("div");
    layer.className = "v12-shortcut-layer";
    layer.style.cssText = "position:absolute;inset:0;z-index:5;pointer-events:none";
    panel.appendChild(layer);
    const panelRect = panel.getBoundingClientRect();
    const occupied: Array<Array<[number, number]>> = [[], [], []];
    panel.querySelectorAll<HTMLElement>(":scope > .v12-bubble, :scope > .v12-quick-lane > .v12-quick-bubble").forEach((el) => {
      const rect = el.getBoundingClientRect();
      const row = Math.max(0, Math.min(2, Math.round((rect.top - panelRect.top) / 22)));
      occupied[row]!.push([rect.left - panelRect.left, rect.right - panelRect.left]);
    });
    for (const item of items) {
      const bubble = this.document.createElement("button");
      bubble.type = "button";
      bubble.tabIndex = -1;
      bubble.className = "v12-shortcut-bubble";
      bubble.dataset.shortcutKey = item.key;
      bubble.dataset.shortcutText = item.text;
      const visibleText = item.text.replace(/\r\n?/g, "↵").replace(/\n/g, "↵").replace(/\t/g, "⇥");
      bubble.textContent = `${item.key} ${visibleText}`;
      bubble.title = `Ctrl+${item.key} 插入：${item.text}`;
      bubble.setAttribute("aria-label", `Ctrl+${item.key} 插入 ${item.text}`);
      bubble.style.cssText = `position:absolute;display:inline-flex;align-items:center;height:20px;max-width:120px;padding:0 6px;box-sizing:border-box;border:1px solid #a39ae3;border-radius:10px;background:rgba(128,112,214,.17);color:#ded7ff;font:10.5px/18px system-ui,'Microsoft YaHei UI',sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:grab;touch-action:none;user-select:none;pointer-events:auto;box-shadow:0 1px 4px rgba(0,0,0,.22)`;
      bubble.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.dispatch({ type: "insert-text", text: item.text });
        this.editor.focusEditor();
      });
      layer.appendChild(bubble);
      const width = bubble.offsetWidth;
      let placed = false;
      for (let row = 0; row < 3 && !placed; row++) {
        const ranges = occupied[row]!.sort((a, b) => a[0] - b[0]);
        let x = 8;
        for (const [left, right] of ranges) {
          if (right + 6 <= x) continue;
          if (left - x >= width) break;
          x = right + 6;
        }
        if (x + width <= panel.clientWidth - 6) {
          bubble.style.top = `${row * 22}px`;
          bubble.style.left = `${x}px`;
          occupied[row]!.push([x, x + width]);
          placed = true;
        }
      }
      if (!placed) bubble.remove();
    }
    if (!layer.querySelector(".v12-shortcut-bubble")) layer.remove();
  }

  /** Global group bubbles: [dynamic gid first-option-content], active group highlighted. */
  private renderShortcutGroupBubbles(panel: HTMLElement, view: FormalView, state: ShortcutGroupsState): void {
    const layer = this.document.createElement("div");
    layer.className = "v12-shortcut-layer v12-shortcut-group-layer";
    layer.style.cssText = "position:absolute;inset:0;z-index:5;pointer-events:none";
    panel.appendChild(layer);
    const panelRect = panel.getBoundingClientRect();
    const occupied: Array<Array<[number, number]>> = [[], [], []];
    panel.querySelectorAll<HTMLElement>(":scope > .v12-bubble, :scope > .v12-quick-lane > .v12-quick-bubble").forEach((el) => {
      const r = el.getBoundingClientRect();
      occupied[Math.max(0, Math.min(2, Math.round((r.top - panelRect.top) / 22)))]!.push([r.left - panelRect.left, r.right - panelRect.left]);
    });
    for (const entry of shortcutGroupQueue(state)) {
      const bubble = this.document.createElement("button");
      bubble.type = "button"; bubble.tabIndex = -1;
      bubble.draggable = false;
      bubble.className = `v12-shortcut-bubble v12-group-bubble${entry.active ? " is-active" : ""}`;
      bubble.dataset.shortcutGroup = entry.group.id; bubble.dataset.gid = String(entry.gid);
      bubble.textContent = `${entry.gid} ${shortcutGroupName(entry.group)}`;
      bubble.title = `快捷字符组 ${entry.gid}${entry.active ? "（当前组）" : ""}：${entry.label}\\nCtrl+↑↓ 切换当前组`;
      bubble.style.cssText = `position:absolute;display:inline-flex;align-items:center;height:20px;max-width:150px;padding:0 8px;box-sizing:border-box;border:1px solid ${entry.active ? "#ece8ff" : "#a39ae3"};border-radius:10px;background:${entry.active ? "rgba(128,112,214,.48)" : "rgba(128,112,214,.17)"};color:#f0ecff;font:10.5px/18px system-ui,'Microsoft YaHei UI',sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:grab;touch-action:none;user-select:none;pointer-events:auto;box-shadow:${entry.active ? "0 0 0 1px rgba(236,232,255,.35),0 0 8px rgba(150,132,255,.4)" : "0 1px 4px rgba(0,0,0,.22)"}`;
      bubble.addEventListener("click", (event) => { if (this.suppressBubbleClick) { event.preventDefault(); event.stopPropagation(); return; } event.preventDefault(); event.stopPropagation(); this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: entry.group.id } }); this.editor.focusEditor(); });
      bubble.addEventListener("contextmenu", (event) => {
        event.preventDefault(); event.stopPropagation();
        const remaining = shortcutGroupQueue(state).filter((item) => item.group.id !== entry.group.id);
        this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: entry.active ? (remaining[0]?.group.id ?? null) : state.activeId, placements: { ...state.placements, [entry.group.id]: { ...entry.placement, enabled: false } } } });
      });
      bubble.addEventListener("dragstart", (event) => {
        const rect = bubble.getBoundingClientRect();
        event.dataTransfer?.setData("application/x-v12-group-drag", JSON.stringify({ id: entry.group.id, offsetX: Math.max(0, (event as DragEvent).clientX - rect.left) }));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      });
      bubble.addEventListener("pointerdown", this.handleGroupPointerDown);
      bubble.addEventListener("pointermove", this.handleGroupPointerMove);
      bubble.addEventListener("pointerup", this.handleGroupPointerUp);
      bubble.addEventListener("pointercancel", this.handleGroupPointerUp);
      layer.appendChild(bubble);
      const width = bubble.offsetWidth;
      // Stored placement is authoritative: gid is derived from it, not from auto-packing.
      bubble.style.top = `${entry.placement.row * 22}px`;
      bubble.style.left = `${Math.max(8, Math.min(entry.placement.x, panel.clientWidth - width - 6))}px`;
    }
    const applyDrop = (event: DragEvent, id: string, offsetX: number, dropToFolder: boolean) => {
      event.preventDefault(); event.stopPropagation();
      const view = this.currentView; const state = view?.state.shortcutGroups;
      if (!state || !state.groups.some((g) => g.id === id)) return;
      const old = state.placements[id];
      if (dropToFolder) {
        const remaining = shortcutGroupQueue(state).filter((item) => item.group.id !== id);
        this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: state.activeId === id ? (remaining[0]?.group.id ?? null) : state.activeId, placements: { ...state.placements, [id]: { enabled: false, row: old?.row ?? 0, x: old?.x ?? 8, ...(old?.color ? { color: old.color } : {}) } } } });
        return;
      }
      const rect = panel.getBoundingClientRect();
      const row = Math.max(0, Math.min(1, Math.floor((event.clientY - rect.top) / 22))) as 0 | 1;
      const x = Math.max(8, Math.round(event.clientX - rect.left - offsetX));
      this.dispatch({ type: "set-shortcut-groups", state: { ...state, placements: { ...state.placements, [id]: { enabled: true, row, x, ...(old?.color ? { color: old.color } : {}) } } } });
    };
    panel.addEventListener("dragover", (event) => { if (event.dataTransfer?.types.includes("application/x-v12-group-drag")) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } });
    panel.addEventListener("drop", (event) => {
      const raw = event.dataTransfer?.getData("application/x-v12-group-drag") ?? "";
      try { const data = JSON.parse(raw) as { id?: unknown; offsetX?: unknown }; if (typeof data.id === "string") applyDrop(event, data.id, typeof data.offsetX === "number" ? data.offsetX : 0, false); } catch { /* not a group drag */ }
    });
  }

  /** Guided mode reuses advanced template and exposes the full operation table on-panel. */
  private renderGuidedTable(): void {
    this.functionPane.querySelector(".v12-guided-table")?.remove();
    if (!this.isGuidedLayout()) return;
    const rows: Array<[string, string]> = [
      ["移动单位", "F2：字符／Token"],
      ["待核对词标记", "F3：开启／关闭红色标记"],
      ["替换选词", "Tab → Enter；候选内 Tab／Enter／Esc"],
      ["快捷建议", "数字 1–4 选词 · 逗号翻组 · Esc 关闭"],
      ["写入编辑器", "Enter 写入；Ctrl+Z 撤销"],
      ["气泡管理", "↹ 气泡 → Enter 操作；Esc 返回"],
    ];
    const table = this.document.createElement("div");
    table.className = "v12-guided-table";
    table.setAttribute("role", "table");
    table.setAttribute("aria-label", "新手完整操作表");
    table.innerHTML = `<div class="v12-guided-title">操作表</div>${rows.map(([name, keys]) => `<div class="v12-guided-row" role="row"><span class="v12-guided-key">${esc(name)}</span><span class="v12-guided-desc">${esc(keys)}</span></div>`).join("")}`;
    this.functionPane.appendChild(table);
  }

  private readonly handleCtrlHintKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed) return;
    if (event.key === "Control") {
      if (event.altKey || event.metaKey) { this.clearCtrlHint(); return; }
      this.ctrlHintHeld = true;
      this.renderCtrlHintBar();
      return;
    }
    if (this.ctrlHintHeld && (event.altKey || event.metaKey)) this.clearCtrlHint();
  };

  private readonly handleCtrlHintKeyUp = (event: KeyboardEvent): void => {
    if (event.key === "Control") { this.clearCtrlHint(); return; }
    if (this.ctrlHintHeld && event.key === "Alt" && event.ctrlKey && !event.altKey && !event.metaKey) this.renderCtrlHintBar();
  };

  private readonly handleCtrlHintBlur = (): void => this.clearCtrlHint();
  private readonly handleCtrlHintVisibility = (): void => {
    if (this.document.visibilityState === "hidden") this.clearCtrlHint();
  };

  private clearCtrlHint(): void {
    this.ctrlHintHeld = false;
    this.ctrlHintBar?.remove();
    this.ctrlHintBar = null;
  }

  /** Anchor to the input-stack boundary, not the (usually much taller) Webview viewport. */
  private positionCtrlHintBar(): void {
    const bar = this.ctrlHintBar;
    if (!bar) return;
    const app = this.appEl.getBoundingClientRect();
    const height = bar.offsetHeight || 28;
    bar.style.left = `${Math.round(app.left)}px`;
    bar.style.width = `${Math.round(app.width)}px`;
    // This is intentionally a transient overlay: users normally size the
    // Webview to the stack, so do not rely on spare space below it. Rise over
    // the bottom inset of the stack while Ctrl is held and disappear on release.
    bar.style.top = `${Math.round(Math.max(4, app.bottom - height - 4))}px`;
  }

  /** Passive hold-to-peek bar: all effective mappings, including untouched built-ins. */
  private renderCtrlHintBar(): void {
    if (!this.ctrlHintHeld || this.disposed) return;
    const view = this.currentView;
    const items = view ? this.shortcutItems(view) : [];
    if (!view || items.length === 0) { this.ctrlHintBar?.remove(); this.ctrlHintBar = null; return; }
    let bar = this.ctrlHintBar;
    if (!bar) {
      bar = this.document.createElement("div");
      bar.className = "v12-ctrl-hint";
      bar.setAttribute("role", "status");
      bar.setAttribute("aria-live", "polite");
      bar.setAttribute("aria-label", "按住 Ctrl 时的快捷键提示");
      this.root.appendChild(bar);
      this.ctrlHintBar = bar;
    }
    bar.replaceChildren();
    const lead = this.document.createElement("span");
    lead.className = "v12-ctrl-hint-lead";
    const activeGroup = view.state.shortcutGroups ? shortcutGroupQueue(view.state.shortcutGroups).find((item) => item.active) : undefined;
    lead.textContent = activeGroup ? `按住 Ctrl · 当前组 ${activeGroup.gid} ${shortcutGroupName(activeGroup.group)} · Ctrl+↑↓ 切换组` : "按住 Ctrl";
    bar.appendChild(lead);
    for (const item of items) {
      const chip = this.document.createElement("span");
      chip.className = "v12-ctrl-hint-item";
      const key = this.document.createElement("kbd");
      key.textContent = item.key;
      const text = this.document.createElement("span");
      text.textContent = item.text.replace(/\r\n?/g, "↵").replace(/\n/g, "↵").replace(/\t/g, "⇥");
      chip.append(key, text);
      bar.appendChild(chip);
    }
    this.positionCtrlHintBar();
  }

  private renderChrome(view: FormalView): void {
    if (!this.isFullLayout() && (this.quickMenuOpen || this.voiceMenuOpen || this.bubbleLayerActive)) {
      this.quickMenuOpen = false;
      this.voiceMenuOpen = false;
      this.bubbleLayerActive = false;
      this.bubbleLayerKey = null;
      this.aliasSettingsKey = null;
      this.aliasSettingsReturnKey = null;
    }
    this.appEl.className = `app ${this.layout === "novice" ? "novice" : this.isGuidedLayout() ? "adv guided" : "adv"}`;
    // Guided mode is the only taller layout, reserved for its on-panel table.
    // Advanced returns to its original compact 96px height with no shortcut tray.
    this.appEl.style.height = this.isGuidedLayout() ? "auto" : "";
    this.bottomEl.style.height = this.isGuidedLayout() ? "204px" : "";
    this.renderTopBar(view);
    if (this.devBar) {
      this.devBar.innerHTML = `<span class="proto-title">V12 · 正式内核接入</span><button class="proto-btn ${this.layout === "novice" ? "active" : ""}" type="button" data-action="set-layout" data-value="novice">新手模式</button><button class="proto-btn ${this.layout === "novice-full" ? "active" : ""}" type="button" data-action="set-layout" data-value="novice-full">新手完整模式</button><button class="proto-btn ${this.layout === "advanced" ? "active" : ""}" type="button" data-action="set-layout" data-value="advanced">进阶模式</button><span class="proto-toast">${esc(this.modal ? "弹层已打开" : "原型布局 · 数据来自真实内核")}</span>`;
    }
    this.renderCandidatePane(view);
    this.renderFunctionPane(view);
    this.renderModal();
    if (this.ctrlHintHeld) this.renderCtrlHintBar();
  }

  /** Dedicated user-bubble lane: distinct shape/tone from replacement anchors and aliases. */
  private renderQuickLane(view: FormalView): void {
    this.functionPane.querySelector(".v12-quick-lane")?.remove();
    if (!this.isFullLayout()) return;
    const ordered = [...this.quickEntries].sort((a, b) => a.row - b.row || a.x - b.x);
    const enabled = ordered.filter((entry) => entry.enabled);
    if (enabled.length === 0) return;
    const managedPanel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    if (managedPanel) {
      this.renderQuickBubblesInManagedPanel(managedPanel, enabled);
      return;
    }
    const lane = this.document.createElement("div");
    lane.className = "v12-quick-lane";
    const trayVisible = this.shortcutItems(view).length > 0;
    lane.style.cssText = `display:flex;align-items:center;gap:6px;flex-wrap:nowrap;overflow-x:auto;padding:4px 10px;border-top:1px solid rgba(85,198,192,.35);font:11px system-ui,'Microsoft YaHei UI',sans-serif;${trayVisible ? "position:absolute;left:0;right:0;bottom:25px;z-index:9;box-sizing:border-box;" : ""}`;
    const title = this.document.createElement("span");
    title.textContent = "◈ 快捷建议";
    title.title = "捕获或 M 登记的快捷建议；与替换锚点、别名分开管理";
    title.style.cssText = "flex:none;color:#55c6c0;font-weight:600";
    lane.appendChild(title);
    for (const entry of enabled) lane.appendChild(this.createQuickBubble(entry));
    this.functionPane.appendChild(lane);
  }

  private createQuickBubble(entry: (typeof this.quickEntries)[number]): HTMLButtonElement {
    const bubble = this.document.createElement("button");
    bubble.type = "button";
    bubble.tabIndex = -1;
    bubble.dataset.layerKey = `quick:${entry.id}`;
    bubble.className = "v12-quick-bubble";
    bubble.dataset.quickSuggestion = entry.id;
    bubble.dataset.row = String(entry.row);
    bubble.textContent = `${entry.origin === "auto" ? "✦" : entry.origin === "manual" ? "＋" : "◈"} ${entry.target}`;
    bubble.title = `快捷建议气泡：${entry.target}\n来源：${entry.origin} · 使用 ${entry.count} 次 · ${entry.row === 2 ? "第三行：结束输入时会自动替换" : `第${entry.row + 1}行：仅快捷建议`}\n点击后依次切换到下一行；只有放到第三行才会在按空格结束时自动替换`;
    bubble.style.cssText = `flex:none;cursor:pointer;border:1px dashed #55c6c0;border-radius:14px;background:${entry.row === 2 ? "rgba(85,198,192,.18)" : "rgba(85,198,192,.09)"};color:#b7f0eb;padding:2px 9px;font:11px system-ui,'Microsoft YaHei UI',sans-serif`;
    bubble.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const nextRow = ((entry.row + 1) % 3) as 0 | 1 | 2;
      this.client.moveQuickSuggestion?.(entry.id, { row: nextRow, x: entry.x, ...(entry.color ? { color: entry.color } : {}) });
    });
    bubble.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.client.trashQuickSuggestion?.(entry.id);
    });
    return bubble;
  }

  /**
   * Managed ordinary bubbles own the same three-row geometry. Quick bubbles
   * share that panel instead of painting a second strip over its red hint line.
   */
  private renderQuickBubblesInManagedPanel(panel: HTMLElement, enabled: readonly (typeof this.quickEntries)[number][]): void {
    const layer = this.document.createElement("div");
    layer.className = "v12-quick-lane v12-quick-lane-panel";
    layer.style.cssText = "position:absolute;inset:0;z-index:6;pointer-events:none;font:11px system-ui,'Microsoft YaHei UI',sans-serif";
    panel.appendChild(layer);
    const cursor = [8, 8, 8];
    panel.querySelectorAll<HTMLElement>(":scope > .v12-bubble").forEach((ordinary) => {
      const row = Math.max(0, Math.min(2, Math.round((Number.parseFloat(ordinary.style.top) || 0) / 22)));
      cursor[row] = Math.max(cursor[row]!, (Number.parseFloat(ordinary.style.left) || 0) + ordinary.offsetWidth + 9);
    });
    for (const entry of enabled) {
      const row = Math.max(0, Math.min(2, entry.row));
      const button = this.createQuickBubble(entry);
      button.dataset.row = String(row);
      button.style.position = "absolute";
      button.style.display = "inline-flex";
      button.style.alignItems = "center";
      button.style.height = "20px";
      button.style.padding = "0 8px";
      button.style.boxSizing = "border-box";
      button.style.top = `${row * 22}px`;
      button.style.left = `${cursor[row]}px`;
      button.style.pointerEvents = "auto";
      button.style.zIndex = "3";
      layer.appendChild(button);
      cursor[row] = cursor[row]! + button.offsetWidth + 6;
    }
  }

  private renderTopBar(view: FormalView): void {
    const fenceState = view.state.fence?.state ?? null;
    const badge =
      fenceState === "open"
        ? '<span class="v12-state-badge open">核对标记 · 编辑中</span>'
        : fenceState === "window"
          ? '<span class="v12-state-badge window">核对标记 · 待确认</span>'
          : view.state.errorMode === "high"
            ? '<span class="v12-state-badge high">核对标记 · 已开启</span>'
            : "";
    this.topEl.innerHTML = `<span class="hint-prefix">提示</span>${badge}<span class="top-note"><b>↑/↓</b> 跳到上一／下一行行首 · <b>Ctrl+←/→</b> 临时按词移动 · <b>Tab</b> 打开替换 · <b>Enter</b> 写入编辑器 · <b>Alt+↑/↓</b> 移动外部编辑器 · 更多见“帮助”</span><button class="v12-layout-btn" type="button" data-action="set-layout" data-value="advanced" title="切换到进阶模式">进阶模式</button>`;
  }

  private renderCandidatePane(view: FormalView): void {
    // Replacement panel covers every active match, not only aliases. Ordinary
    // anchors are replaceable too: a draft "张叁" must offer "张三".
    // The table always keeps three physical rows A/B/C; unused rows stay blank
    // so focus and pane height do not jump with hit count.
    const rows = (view.queue ?? [])
      .map((row) => ({ row, visible: this.visibleCandidates(row) }))
      .filter((entry) => entry.visible.length > 0)
      .slice(0, 3);
    const slots = ["A", "B", "C"] as const;
    const tableRows = slots
      .map((slot, rowIndex) => {
        const entry = rows[rowIndex];
        if (!entry) {
          return `<tr><td class="slot-cell"><span class="slot ${slot.toLowerCase()}">${slot}</span></td><td class="cand-strip-cell"><div class="cand-strip"></div></td></tr>`;
        }
        const { row, visible } = entry;
        const candidates = visible.map((candidate, displayIndex) => {
          const defaulted = candidate.index === row.defaultTargetIndex;
          return `<button class="cand${defaulted ? " is-default" : ""}" type="button" tabindex="-1" data-action="choose-candidate" data-match="${esc(row.match.id)}" data-index="${candidate.index}" title="用「${esc(candidate.text)}」替换"><span class="idx">${displayIndex + 1}</span><span class="word">${esc(candidate.text)}</span>${defaulted ? '<span class="tag-default">默认</span>' : ""}</button>`;
        }).join("");
        const overflow = visible.length > 3;
        return `<tr><td class="slot-cell"><span class="slot ${slot.toLowerCase()}">${slot}</span></td><td class="cand-strip-cell"><div class="cand-strip"${overflow ? ' title="左右滚动查看其余候选"' : ""}>${candidates}</div></td></tr>`;
      })
      .join("");
    const table = `<div class="cand-table-wrap"><table class="cand-table" aria-label="替换候选表"><tbody>${tableRows}</tbody></table></div>`;
    if (this.layout === "novice") {
      const withChoices = rows.filter((entry) => entry.visible.length > 0).length;
      this.candidatePane.innerHTML = `<div class="pane-head"><span class="pane-title">替换面板</span><span class="repl-count">${withChoices} 组可替换</span><span class="push muted">${withChoices > 0 ? "Tab 选择 · Enter 替换 · Esc 返回" : "暂无待替换候选"}</span></div>${table}`;
    } else {
      this.candidatePane.innerHTML = table;
    }
  }

  private suiteButtons(view: FormalView): string {
    const characterActive = view.state.editMode === "character";
    return `<button class="seg-item ${characterActive ? "active" : ""}" type="button" role="radio" aria-checked="${characterActive}" tabindex="${characterActive ? 0 : -1}" data-action="set-edit-mode" data-value="character" title="逐字移动（F2 切换）">字符</button><button class="seg-item ${!characterActive ? "active" : ""}" type="button" role="radio" aria-checked="${!characterActive}" tabindex="${!characterActive ? 0 : -1}" data-action="set-edit-mode" data-value="token" title="按完整词语移动（F2 切换）">按词</button>`;
  }

  private errorButtons(view: FormalView): string {
    const normalActive = view.state.errorMode === "normal";
    return `<button class="seg-item ${normalActive ? "active lav" : ""}" type="button" role="radio" aria-checked="${normalActive}" tabindex="${normalActive ? 0 : -1}" data-action="set-error-mode" data-value="normal" title="不显示待核对词标记（F3 切换）">不标记</button><button class="seg-item high-red ${!normalActive ? "active high-red" : ""}" type="button" role="radio" aria-checked="${!normalActive}" tabindex="${!normalActive ? 0 : -1}" data-action="set-error-mode" data-value="high" title="用红色标出需要替换或核对的词（F3 切换）">标红</button>`;
  }

  private backspaceLabel(view: FormalView): string {
    const unit =
      view.state.backspaceSuite === "character" ? "字符" : "Token";
    return view.state.deletionFollowsMovement === true
      ? unit
      : `${unit}·独立`;
  }

  private backspaceDescription(view: FormalView): string {
    const unit = view.state.backspaceSuite === "character" ? "字符" : "Token";
    return view.state.deletionFollowsMovement === true ? `跟随${unit}` : `${unit}·独立`;
  }

  private pronounButton(view: FormalView): string {
    const glyph = view.state.aliasDefault ?? "他";
    return `<button class="default-pronoun-btn" type="button" data-action="cycle-pronoun" title="切换默认人称：他 / 她 / 它">${esc(glyph)}</button>`;
  }

  private hitSummary(view: FormalView): string {
    const row = this.focusRow(view);
    if (!row) {
      const anchorCount = view.state.matches.filter(
        (match) => match.item.kind === "normal",
      ).length;
      return anchorCount > 0
        ? `<span class="v12-anchor-summary">已高亮 ${anchorCount} 处 · 右键替换</span>`
        : '<span class="v12-muted">没有匹配项</span>';
    }
    const hint = this.focusedHintInfo(view);
    const key = (row.match.item as { key?: string } | undefined)?.key;
    return `<span class="hit-badge">${esc(row.slot)}</span><span class="hit-word">${esc(row.match.text)}</span>${key ? `<span class="hit-key">${esc(key)}</span>` : ""}<span class="hit-arrow">→</span><span class="hit-target">${esc(hint?.target ?? "—")}</span>`;
  }

  private renderFunctionPane(view: FormalView): void {
    const managed = view.state.managedActivation === true;
    const suites = `<span class="seg" role="radiogroup" data-seg="edit" aria-label="移动方式">${this.suiteButtons(view)}</span><span class="seg" role="radiogroup" data-seg="error" aria-label="错误模式">${this.errorButtons(view)}</span><button class="top-chip v12-replace-entry" type="button" data-action="open-replace-panel" title="打开替换面板（Tab 到这里后按 Enter）">替换…</button><button class="top-chip v12-delete-unit-btn" type="button" data-action="cycle-backspace" aria-label="Backspace：${esc(this.backspaceDescription(view))}" title="退格粒度：${esc(this.backspaceDescription(view))}。点击切换；Ctrl+Backspace/Delete 临时反转；设置侧栏可恢复跟随移动">⌫ ${esc(this.backspaceLabel(view))}</button>`;
    const fenceState = view.state.fence?.state ?? null;
    const fenceBadge =
      fenceState === "open"
        ? '<span class="v12-fence-badge open">核对标记 · 编辑中</span>'
        : fenceState === "window"
          ? '<span class="v12-fence-badge window">核对标记 · 待确认</span>'
          : "";
    const row = this.focusRow(view);
    const hint = this.focusedHintInfo(view);
    const visibleCount = row ? this.visibleCandidates(row).length : 0;
    const undoDisabled = view.state.canUndo ? "" : " disabled";
    const enter = `<button class="fn-btn primary" type="button" data-action="enter" title="Enter 写入"><span class="kbd">Enter</span> 写入</button>`;
    const pronoun = this.pronounButton(view);
    const statusDefault = view.state.aliasDefault ?? "他";
    const undoButton = `<button class="fn-btn" type="button" data-action="undo" title="撤销上一步（Ctrl+Z）"${undoDisabled}><span class="kbd">Ctrl+Z</span> 撤销</button>`;

    if (this.layout === "novice") {
      this.functionPane.innerHTML = `
        <div class="pane-head suite-head">${suites}${fenceBadge}${this.hitSummary(view)}</div>
        <div class="fn-rows">
          <div class="fn-row"><span class="fn-label">替换</span><span class="fn-status">按 Tab 走到「替换…」再按 Enter 打开面板；面板内 Tab 选候选，Enter 替换，Esc 返回</span><span class="fn-spacer"></span><span class="fn-note">${visibleCount} 个候选 · <b>也可直接点击候选</b></span></div>
          <div class="fn-row"><span class="fn-label">默认</span><span class="fn-status">当前默认用词：<b>${esc(statusDefault)}</b>（点击右下角单字按钮切换）</span>${undoButton}<span class="fn-spacer"></span><span class="fn-note">右下角“他”按钮会切换这里显示的默认用词</span></div>
          <div class="fn-row"><span class="fn-label">操作</span><button class="fn-btn" type="button" data-action="more">更多 ▾</button><button class="fn-btn" type="button" data-action="help">帮助 ?</button><span class="fn-spacer"></span><span class="fn-note"><b>Enter</b> 写入；再按 Tab 离开本工具</span>${pronoun}${enter}</div>
        </div>`;
    } else {
      this.functionPane.innerHTML = `
        <div class="fn-reverse-l">
          <div class="rl-top">${suites}${fenceBadge}<span class="top-push"></span><button class="top-chip v12-layout-btn" type="button" data-action="set-layout" data-value="${this.isGuidedLayout() ? "advanced" : "novice"}" title="${this.isGuidedLayout() ? "切换到进阶模式" : "切换到新手模式"}">${this.isGuidedLayout() ? "进阶模式" : "新手模式"}</button><button class="top-help" type="button" data-action="help" title="帮助与操作表">?</button></div>
          <div class="rl-column">
            <div class="rl-row v12-rl-hint" title="Tab 到「替换…」再按 Enter 打开替换面板">Tab 替换…</div>
            <div class="rl-enter-row">${managed ? "" : pronoun}<button class="rl-row enter" type="button" data-action="enter" title="Enter 写入"><span class="kbd">Enter</span><span>写入</span></button></div>
          </div>
        </div>`;
    }
    this.aliasSortable?.destroy();
    this.aliasSortable = null;
    if (!managed && this.isFullLayout()) {
      // Full layouts always use the normal bubble panel. Non-managed users
      // simply have no ordinary bubbles in it; quick and shortcut bubbles share it.
      const panel = this.document.createElement("div");
      panel.className = "v12-bubble-panel";
      panel.dataset.bubblePanel = "";
      this.functionPane.append(panel);
    }
    if (managed) {
      // Generic bubbles exist only in advanced mode. Novice mode keeps only
      // the existing fixed third-person pronoun learning button.
      if (this.isFullLayout()) {
        const panel = this.document.createElement("div");
        panel.className = "v12-bubble-panel";
        panel.dataset.bubblePanel = "";
        panel.innerHTML = this.renderBubblePanel(view);
        this.functionPane.append(panel);
      }
      // The little red folder lives in the rightmost function pane. It stays
      // reachable in both layouts; active bubbles use the existing advanced shelf.
      this.functionPane.insertAdjacentHTML("beforeend", this.renderDormantFolder(view));
    } else {
      const aliasHtml = this.renderAliasTray(view);
      if (aliasHtml.length > 0) {
        const tray = this.document.createElement("div");
        tray.className = "v12-alias-tray";
        tray.dataset.aliasTray = "";
        tray.setAttribute("aria-label", "别名默认用词气泡");
        tray.innerHTML = aliasHtml;
        if (this.layout === "novice") {
          const rows = this.functionPane.querySelector(".fn-rows");
          rows?.parentNode?.insertBefore(tray, rows);
        } else {
          const rl = this.functionPane.querySelector(".fn-reverse-l");
          const column = rl?.querySelector(".rl-column");
          rl?.insertBefore(tray, column ?? null);
        }
        this.mountAliasSortable(tray);
      }
    }
    if (this.isFullLayout()) {
      this.functionPane.insertAdjacentHTML("beforeend", this.renderDormantQuickFolder(view));
      this.functionPane.insertAdjacentHTML("beforeend", this.renderDormantGroupFolder(view));
      this.bindShortcutGroupDrag();
    }
    this.renderExtensionControls(view);
    this.renderQuickLane(view);
    const bubblePanel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    if (bubblePanel) this.renderShortcutBubbles(bubblePanel, view);
    this.renderGuidedTable();
    this.renderAliasEditor();
    if (this.aliasSettingsKey !== null) this.focusAliasEditor();
    else if (this.bubbleLayerActive) this.focusBubbleLayer();
  }

  /** Ordered keyboard targets inside the explicit bubble handoff layer. */
  private bubbleLayerTargets(): HTMLElement[] {
    if (!this.bubbleLayerActive) return [];
    const drawerKey = this.bubbleFolderOpen ? "drawer:ordinary:" : this.quickFolderOpen ? "drawer:quick:" : "";
    if (drawerKey) {
      const drawer = this.functionPane.querySelector<HTMLElement>(".v12-folder-drawer");
      const items = [...(drawer?.querySelectorAll<HTMLElement>(`[data-layer-key^="${drawerKey}"]`) ?? [])];
      if (items.length > 0) return items;
      const toggle = this.functionPane.querySelector<HTMLElement>(`[data-layer-key="${this.bubbleFolderOpen ? "folder:ordinary" : "folder:quick"}"]`);
      return toggle ? [toggle] : [];
    }
    const position = (el: HTMLElement) => [Number.parseFloat(el.style.top) || Number(el.dataset.row ?? 0), el.getBoundingClientRect().left] as const;
    const ordinary = [...this.functionPane.querySelectorAll<HTMLElement>(".v12-bubble.is-alias[data-layer-key]")].sort((a, b) => position(a)[0] - position(b)[0] || position(a)[1] - position(b)[1]);
    const quick = [...this.functionPane.querySelectorAll<HTMLElement>(".v12-quick-bubble[data-layer-key]")].sort((a, b) => position(a)[0] - position(b)[0] || position(a)[1] - position(b)[1]);
    const targets: Array<HTMLElement | null> = [...ordinary, this.functionPane.querySelector(".v12-folder-toggle[data-layer-key='folder:ordinary']"), ...quick, this.functionPane.querySelector(".v12-folder-toggle[data-layer-key='folder:quick']")];
    return targets.filter((item): item is HTMLElement => item !== null && item.isConnected);
  }

  private focusBubbleLayer(): void {
    if (!this.bubbleLayerActive || this.aliasSettingsKey !== null) return;
    const targets = this.bubbleLayerTargets();
    const target = targets.find((item) => item.dataset.layerKey === this.bubbleLayerKey) ?? targets[0];
    if (!target) return;
    this.bubbleLayerKey = target.dataset.layerKey ?? null;
    target.focus({ preventScroll: true });
  }

  private moveBubbleLayerFocus(direction: 1 | -1): void {
    const targets = this.bubbleLayerTargets();
    if (targets.length === 0) return;
    const current = targets.indexOf(this.document.activeElement as HTMLElement);
    const next = targets[(Math.max(0, current) + direction + targets.length) % targets.length]!;
    this.bubbleLayerKey = next.dataset.layerKey ?? null;
    next.focus({ preventScroll: true });
  }

  private enterBubbleLayer(): void {
    if (!this.isFullLayout()) return;
    this.quickMenuOpen = false;
    this.voiceMenuOpen = false;
    this.bubbleLayerActive = true;
    this.bubbleFolderOpen = false;
    this.quickFolderOpen = false;
    const view = this.currentView;
    if (view) this.renderFunctionPane(view);
    this.focusBubbleLayer();
  }

  private exitBubbleLayer(): void {
    if (!this.bubbleLayerActive) return;
    this.bubbleLayerActive = false;
    this.bubbleLayerKey = null;
    this.aliasSettingsKey = null;
    this.aliasSettingsReturnKey = null;
    this.bubbleFolderOpen = false;
    this.quickFolderOpen = false;
    const view = this.currentView;
    if (view) this.renderFunctionPane(view);
    this.functionPane.querySelector<HTMLElement>(".v12-bubble-gateway-btn")?.focus({ preventScroll: true });
  }

  private openAliasSettings(key: string): void {
    const items = this.currentView?.state.aliasItems ?? [];
    const selected = items.find((item) => item.key === key) ?? items[0];
    if (!selected) return;
    if (this.aliasSettingsKey === null) this.aliasSettingsReturnKey = this.bubbleLayerKey;
    this.aliasSettingsKey = selected.key;
    const view = this.currentView;
    if (view) this.renderFunctionPane(view);
    this.focusAliasEditor();
  }

  private closeAliasSettings(): void {
    if (this.aliasSettingsKey === null) return;
    this.aliasSettingsKey = null;
    this.bubbleLayerKey = this.aliasSettingsReturnKey ?? this.bubbleLayerKey;
    this.aliasSettingsReturnKey = null;
    const view = this.currentView;
    if (view) this.renderFunctionPane(view);
    this.focusBubbleLayer();
  }

  private aliasEditorControls(): HTMLElement[] {
    return [...this.appEl.querySelectorAll<HTMLElement>(".v12-alias-editor button:not([disabled])")];
  }

  private focusAliasEditor(): void {
    if (this.aliasSettingsKey === null) return;
    const controls = this.aliasEditorControls();
    const preferred = controls.find((item) => item.hasAttribute("data-alias-editor-focus") && item.classList.contains("is-default")) ?? controls.find((item) => item.hasAttribute("data-alias-editor-focus")) ?? controls[0];
    preferred?.focus({ preventScroll: true });
  }

  /** Direct alias settings editor: switch alias group and choose its saved default target. */
  private renderAliasEditor(): void {
    this.appEl.querySelectorAll(".v12-alias-editor").forEach((node) => node.remove());
    if (this.aliasSettingsKey === null || !this.isFullLayout()) return;
    const items = this.currentView?.state.aliasItems ?? [];
    const selected = items.find((item) => item.key === this.aliasSettingsKey) ?? items[0];
    if (!selected) { this.aliasSettingsKey = null; return; }
    this.aliasSettingsKey = selected.key;
    const anchor = this.functionPane.querySelector<HTMLElement>(".v12-bubble-gateway-btn");
    const rect = anchor?.getBoundingClientRect();
    const groups = items.map((item) => `<button type="button" data-action="alias-editor-group" data-alias-key="${esc(item.key)}" aria-pressed="${item.key === selected.key}" title="别名组：${esc(item.key)}" style="font:10px system-ui,'Microsoft YaHei UI',sans-serif;border:1px solid ${item.key === selected.key ? "#d8b94e" : "#46505e"};border-radius:5px;padding:1px 6px;cursor:pointer;background:${item.key === selected.key ? "rgba(232,200,75,.15)" : "#1b212c"};color:${item.key === selected.key ? "#f4dfa0" : "#a8b2bf"}">${esc(item.key)}</button>`).join("");
    const targets = selected.targets.map((target, index) => `<button type="button" data-action="alias-editor-default" data-alias-editor-focus data-alias-key="${esc(selected.key)}" data-target="${esc(target)}" aria-pressed="${target === selected.defaultTarget}" title="设为默认用词：${esc(target)}" style="display:flex;align-items:center;gap:7px;width:100%;text-align:left;font:11px system-ui,'Microsoft YaHei UI',sans-serif;border:1px solid ${target === selected.defaultTarget ? "#d8b94e" : "#3d4654"};border-radius:5px;padding:3px 7px;margin:2px 0;cursor:pointer;background:${target === selected.defaultTarget ? "rgba(232,200,75,.13)" : "#1b212c"};color:${target === selected.defaultTarget ? "#f5e2aa" : "#c7ced8"}"><span style="color:#7d8996;font-size:9px">${index + 1}</span><span>${esc(target)}</span>${target === selected.defaultTarget ? '<span style="margin-left:auto;font-size:9px;color:#e9cf73">● 默认</span>' : ""}</button>`).join("");
    this.appEl.insertAdjacentHTML("beforeend", `<div class="v12-ext-menu v12-alias-editor" data-alias-editor role="dialog" aria-label="别名设置" style="position:fixed;z-index:10003;border-radius:7px;box-shadow:0 6px 22px rgba(0,0,0,.48);font:11px/1.45 system-ui,'Microsoft YaHei UI',sans-serif;color:#d9dde6;padding:7px 9px;width:225px;border:1px solid rgba(232,200,75,.55);background:#1d2027;right:${Math.max(8, Math.round(window.innerWidth - (rect?.right ?? window.innerWidth - 8)))}px;top:${Math.round((rect?.bottom ?? 30) + 4)}px"><div style="display:flex;align-items:center;gap:7px;margin-bottom:5px"><span style="color:#e9d58e">别名设置</span><span style="color:#8d99a6;font-size:9px">选择即保存默认词</span><button type="button" tabindex="0" data-action="close-alias-editor" aria-label="关闭别名设置" style="margin-left:auto;border:0;background:transparent;color:#929ca9;cursor:pointer;font-size:11px">×</button></div><div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:5px">${groups}</div>${targets}</div>`);
  }

  /** Compact advanced-only controls. Ambient Tab reaches command buttons; bubbles use the gateway layer. */
  private renderExtensionControls(view: FormalView): void {
    this.appEl.querySelectorAll(".v12-ext-menu").forEach((node) => node.remove());
    if (!this.isFullLayout()) return;
    const top = this.functionPane.querySelector(".fn-reverse-l .rl-top");
    if (!top) return;
    const enabledCount = this.quickEntries.filter((entry) => entry.enabled).length;
    const high = view.state.errorMode === "high";
    const voiceOn = this.voiceSettings.enabled && high;
    const quickStyle = `font:10px system-ui,'Microsoft YaHei UI',sans-serif;line-height:17px;padding:1px 6px;border-radius:10px;cursor:pointer;border:1px solid ${this.quickMenuOpen ? "#62d7cf" : "rgba(85,198,192,.5)"};background:rgba(85,198,192,.09);color:#a9efea`;
    const voiceWrapStyle = `display:inline-flex;align-items:stretch;line-height:17px;border-radius:10px;overflow:hidden;border:1px solid ${voiceOn ? "#ef6b73" : "rgba(239,107,115,.46)"};background:${voiceOn ? "rgba(239,107,115,.24)" : "rgba(239,107,115,.06)"};color:${voiceOn ? "#ffd0d3" : high ? "#d69da1" : "#96777a"};opacity:${high ? "1" : ".62"}`;
    const voicePart = `font:10px system-ui,'Microsoft YaHei UI',sans-serif;line-height:17px;border:0;background:transparent;color:inherit;padding:0;margin:0;`;
    const voiceIcon = `<span style="display:inline-block;width:5px;height:5px;border-radius:50%;vertical-align:1px;margin-right:3px;background:${voiceOn ? "#ff8e95" : "transparent"};border:1px solid ${voiceOn ? "#ff8e95" : "#c58388"};box-shadow:${voiceOn ? "0 0 5px rgba(255,142,149,.7)" : "none"}"></span>`;
    const controlsHtml = `<span class="v12-ext-controls" style="display:inline-flex;align-items:center;gap:4px;flex:none;margin-left:4px"><button class="v12-quick-menu-btn" type="button" tabindex="0" data-action="toggle-quick-menu" aria-haspopup="dialog" aria-expanded="${this.quickMenuOpen}" aria-label="快捷建议管理，已启用 ${enabledCount} 项" title="快捷建议管理（已启用 ${enabledCount} 项）" style="${quickStyle}">◈ 快捷建议${enabledCount > 0 ? ` <b>${enabledCount}</b>` : ""}</button><span class="v12-voice-split" style="${voiceWrapStyle}"><button class="v12-voice-toggle-btn" type="button" tabindex="0" data-action="toggle-voice-suite" aria-pressed="${voiceOn}" ${high ? "" : "disabled"} aria-label="语音优化${voiceOn ? "已开启，点击关闭" : "已关闭，点击开启"}" title="${high ? (voiceOn ? "语音优化已开启，点击一次关闭" : "语音优化已关闭，点击一次开启") : "先开启核对标记模式"}" style="${voicePart}cursor:${high ? "pointer" : "default"};padding:0 4px 0 6px">${voiceIcon}语音优化</button><button class="v12-voice-menu-btn" type="button" tabindex="-1" data-action="toggle-voice-menu" aria-haspopup="dialog" aria-expanded="${this.voiceMenuOpen}" ${high ? "" : "disabled"} aria-label="打开语音优化设置" title="打开语音优化下拉设置" style="${voicePart}cursor:${high ? "pointer" : "default"};padding:0 5px 0 4px;border-left:1px solid rgba(239,107,115,.3)">▾</button></span><button class="v12-bubble-gateway-btn" type="button" tabindex="0" data-action="enter-bubble-layer" aria-controls="v12-bubble-layer" aria-expanded="${this.bubbleLayerActive}" title="移交焦点到气泡与别名（Esc 返回）" style="font:10px system-ui,'Microsoft YaHei UI',sans-serif;line-height:17px;padding:1px 6px;border-radius:10px;cursor:pointer;border:1px solid ${this.bubbleLayerActive ? "#9db8ff" : "rgba(157,184,255,.46)"};background:${this.bubbleLayerActive ? "rgba(157,184,255,.2)" : "rgba(157,184,255,.07)"};color:${this.bubbleLayerActive ? "#e0eaff" : "#b4c7ee"}">↹ 气泡</button></span>`;
    const push = top.querySelector(".top-push");
    if (push) push.insertAdjacentHTML("beforebegin", controlsHtml);
    else top.insertAdjacentHTML("beforeend", controlsHtml);
    const popupBase = "position:fixed;z-index:10002;border-radius:7px;box-shadow:0 6px 22px rgba(0,0,0,.48);font:11px/1.45 system-ui,'Microsoft YaHei UI',sans-serif;color:#d9dde6;padding:7px 9px;";
    const quickBtn = this.functionPane.querySelector<HTMLElement>(".v12-quick-menu-btn");
    if (this.quickMenuOpen && quickBtn) {
      const rect = quickBtn.getBoundingClientRect();
      const ordered = [...this.quickEntries].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.row - b.row || a.x - b.x);
      const rowsHtml = ordered.length === 0
        ? '<div style="color:#8f99a8;min-width:210px">暂无快捷建议</div>'
        : ordered.map((entry) => {
          const glyph = entry.origin === "auto" ? "✦" : entry.origin === "manual" ? "＋" : "◈";
          const control = "font:10px system-ui,sans-serif;cursor:pointer;border:1px solid #485363;border-radius:4px;background:#202632;color:#b7c0cc;padding:1px 5px";
          const right = entry.enabled
            ? `<button type="button" tabindex="-1" data-action="quick-menu-cycle" data-id="${esc(entry.id)}" title="切换到下一行" style="${control}">⇄ 行</button><button type="button" tabindex="-1" data-action="quick-menu-trash" data-id="${esc(entry.id)}" title="停用并保留数据" style="${control}">停用</button>`
            : `<button type="button" tabindex="-1" data-action="quick-menu-restore" data-id="${esc(entry.id)}" title="恢复原行位与颜色" style="${control}">↺ 恢复</button>`;
          return `<div style="display:flex;align-items:center;gap:5px;white-space:nowrap;padding:2px 0;opacity:${entry.enabled ? "1" : ".62"}"><span style="color:${entry.enabled ? "#6fd9d2" : "#7f8b98"};min-width:54px">${glyph} ${esc(entry.target)}</span><span style="color:#818d9b;font-size:10px;flex:1">${entry.row === 2 ? "第三行·自动替换" : `第${entry.row + 1}行`} · ${entry.count}次</span>${right}</div>`;
        }).join("");
      this.appEl.insertAdjacentHTML("beforeend", `<div class="v12-ext-menu v12-quick-menu-pop" data-extension-menu role="dialog" aria-label="快捷建议管理" style="${popupBase}right:${Math.max(8, Math.round(window.innerWidth - rect.right))}px;top:${Math.round(rect.bottom + 4)}px;width:max-content;max-width:min(390px,calc(100vw - 16px));max-height:220px;overflow-y:auto;border:1px solid rgba(85,198,192,.55);background:#1b222c"><div style="display:flex;align-items:center;justify-content:space-between;gap:14px;color:#9de3de;margin-bottom:3px"><span>◈ 快捷建议</span><button type="button" tabindex="-1" data-action="close-quick-menu" title="关闭" style="border:0;background:transparent;color:#8794a0;cursor:pointer;font-size:11px">×</button></div>${rowsHtml}</div>`);
    }
    const voiceBtn = this.functionPane.querySelector<HTMLElement>(".v12-voice-menu-btn");
    if (this.voiceMenuOpen && high && voiceBtn) {
      const rect = voiceBtn.getBoundingClientRect();
      const active = "border-color:#ef6b73;background:rgba(239,107,115,.18);color:#ffd0d3";
      const idle = "border-color:#4a5360;background:#1c222c;color:#aeb6c1";
      const option = (action: string, value: string, on: boolean, label: string) => `<button type="button" tabindex="-1" data-action="${action}" data-value="${value}" aria-pressed="${on}" style="font:10px system-ui,sans-serif;border:1px solid;border-radius:4px;padding:1px 7px;cursor:pointer;${on ? active : idle}">${label}</button>`;
      this.appEl.insertAdjacentHTML("beforeend", `<div class="v12-ext-menu v12-voice-menu-pop" data-extension-menu role="dialog" aria-label="语音优化设置" style="${popupBase}right:${Math.max(8, Math.round(window.innerWidth - rect.right))}px;top:${Math.round(rect.bottom + 4)}px;width:max-content;min-width:180px;border:1px solid rgba(239,107,115,.6);background:#221c24"><div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;color:#ffb6bb"><span class="v12-voice-state" style="font-size:10px;border-radius:8px;padding:0 6px;background:${voiceOn ? "rgba(239,107,115,.22)" : "#2b222b"};color:${voiceOn ? "#ffd9dc" : "#ba9298"}">${voiceOn ? "● 已开启" : "○ 已关闭"}</span><span>语音优化设置</span><button type="button" tabindex="-1" data-action="close-voice-menu" title="关闭" style="margin-left:auto;border:0;background:transparent;color:#9c818c;cursor:pointer;font-size:11px">×</button></div><div style="display:flex;align-items:center;gap:5px;margin:3px 0"><span style="color:#b69da5;width:31px">标点</span>${option("set-voice-punctuation", "keep", this.voiceSettings.punctuation === "keep", "保留")}${option("set-voice-punctuation", "clear", this.voiceSettings.punctuation === "clear", "闭合清除")}</div><div style="display:flex;align-items:center;gap:5px;margin:3px 0"><span style="color:#b69da5;width:31px">数字</span>${option("set-voice-numbers", "keep", this.voiceSettings.numbers === "keep", "不处理")}${option("set-voice-numbers", "chinese", this.voiceSettings.numbers === "chinese", "中文数字")}</div></div>`);
    }
  }

  private saveVoiceSuite(): void {
    try { this.document.defaultView?.localStorage.setItem("v12.voiceSuite", JSON.stringify(this.voiceSettings)); } catch { /* session only */ }
    this.client.saveGlobalPreferences?.({ voice: { ...this.voiceSettings } });
  }

  private applyVoiceSuite(persist = true): void {
    if (persist) this.saveVoiceSuite();
    this.dispatch({ type: "set-voice-suite", enabled: this.voiceSettings.enabled, punctuation: this.voiceSettings.punctuation, numbers: this.voiceSettings.numbers });
  }

  private renderBubblePanel(view: FormalView): string {
    const layout = view.state.bubbleLayout ?? {};
    const entries = new Map(
      (view.state.bubbleEntries ?? []).map((entry) => [entry.identity, entry]),
    );
    const placed = Object.entries(layout)
      .map(([identity, placement]) => ({ identity, placement, entry: entries.get(identity) }))
      .filter(
        (item): item is typeof item & { entry: NonNullable<typeof item.entry> } =>
          Boolean(item.entry && item.entry.enabled),
      );
    const byPinyin = new Map<string, string[]>();
    for (const item of placed) {
      const key = item.entry.itemKey;
      byPinyin.set(key, [...(byPinyin.get(key) ?? []), item.entry.text]);
    }
    const conflicts = [...byPinyin.entries()].filter(([, names]) => names.length > 1);
    const duplicatedKeys = new Set(conflicts.map(([key]) => key));
    const bubbles = placed
      .filter((item) => !duplicatedKeys.has(item.entry.itemKey))
      .map(({ identity, placement, entry }) => {
        const row = Math.max(0, Math.min(2, placement.row));
        const left = Math.max(0, Math.round(placement.x));
        const color =
          placement.color && /^#[0-9a-fA-F]{3,8}$/.test(placement.color)
            ? placement.color
            : entry.kind === "alias"
              ? "#e8c84b"
              : "#9db8ff";
        const title =
          entry.kind === "alias"
            ? `${entry.text}（别名）：左键切换默认用词；右键撤销上一次自动替换；拖动摆放，拖到右侧红文件夹停用`
            : `${entry.text}（锚点）：右键撤销上一次自动替换；拖动摆放，拖到右侧红文件夹停用`;
        return `<button class="v12-bubble${entry.kind === "normal" ? " is-anchor" : " is-alias"}" type="button" tabindex="-1" data-layer-key="${entry.kind === "alias" ? `ordinary:${esc(identity)}` : ""}" data-bubble="${esc(identity)}" data-alias="${entry.kind === "alias" ? esc(entry.itemKey) : ""}" data-action="${entry.kind === "alias" ? "cycle-alias-default" : "noop-bubble"}" title="${esc(title)}" style="left:${left}px;top:${row * 22}px;--bubble-color:${color};"><span class="v12-bubble-label">${esc(entry.target || "—")}</span></button>`;
      })
      .join("");
    const error =
      conflicts.length > 0
        ? `<div class="v12-bubble-error" role="alert">同一拼音只能放置一个气泡：${conflicts
            .map(([key, names]) => `${esc(key)}（${names.map(esc).join(" / ")}）`)
            .join("；")}</div>`
        : "";
    return `${error}<div class="v12-bubble-divider" aria-hidden="true"></div>${bubbles}`;
  }

  /** Dormant bubbles live in the rightmost function pane, not in the trash. */
  private renderDormantFolder(view: FormalView): string {
    const layout = view.state.bubbleLayout ?? {};
    const dormant = (view.state.bubbleEntries ?? [])
      .filter((entry) => !entry.enabled && Object.prototype.hasOwnProperty.call(layout, entry.identity))
      .map((entry) => ({
        entry,
        color:
          layout[entry.identity]?.color && /^#[0-9a-fA-F]{3,8}$/.test(layout[entry.identity]!.color!)
            ? layout[entry.identity]!.color!
            : entry.kind === "alias" ? "#bba8ff" : "#45d6e6",
      }));
    const caps = dormant.slice(0, 4).map((item, index) =>
      `<button type="button" tabindex="-1" class="v12-folder-cap p${index + 1}" style="--c:${item.color}" data-action="restore-dormant-bubble" data-bubble="${esc(item.entry.identity)}" title="点选或拖出恢复：${esc(item.entry.target)}" aria-label="恢复停用气泡 ${esc(item.entry.target)}"></button>`,
    ).join("");
    const icon = `<div class="v12-folder v12-folder-compact${this.bubbleFolderOpen ? " is-open" : ""}" data-bubble-folder aria-label="停用气泡文件夹"><span class="tab"></span><span class="frame"></span><span class="bunch">${caps}</span><span class="lip"></span><span class="badge">${dormant.length}</span><button type="button" tabindex="-1" data-layer-key="folder:ordinary" class="v12-folder-toggle" data-action="toggle-bubble-folder" aria-expanded="${this.bubbleFolderOpen}" title="停用气泡文件夹：点击展开；露出的颜色可直接点选恢复"></button></div>`;
    if (!this.bubbleFolderOpen) return icon;
    const items = dormant.length
      ? dormant.map((item) =>
          `<button type="button" tabindex="-1" data-layer-key="drawer:ordinary:${esc(item.entry.identity)}" class="v12-dormant-item${item.entry.kind === "normal" ? " anchor" : ""}" style="--c:${item.color}" data-action="restore-dormant-bubble" data-bubble="${esc(item.entry.identity)}" title="点选恢复或拖出到气泡轨道"><span class="dot"></span><span class="word">${esc(item.entry.target || item.entry.text)}</span></button>`,
        ).join("")
      : '<div class="v12-dormant-empty">文件夹是空的</div>';
    return `${icon}<div class="v12-folder-drawer" role="dialog" aria-label="停用气泡"><div class="otab"></div><div class="ohead"><span class="ficon"><svg width="19" height="18" viewBox="0 0 29 27"><path d="M2.5 5.6A3.1 3.1 0 0 1 5.6 2.5h6.7l3 3.1h8.1a3.1 3.1 0 0 1 3.1 3.1v11.7a3.1 3.1 0 0 1-3.1 3.1H5.6a3.1 3.1 0 0 1-3.1-3.1z" fill="#ffb1b4"/><path d="M2.5 10h24v10.4a3.1 3.1 0 0 1-3.1 3.1H5.6a3.1 3.1 0 0 1-3.1-3.1z" fill="#ff8f94"/></svg></span><span class="otitle">停用气泡 <span class="ocount">${dormant.length}</span></span><span class="osub">点选恢复 · 可拖出</span><button type="button" tabindex="-1" class="collapse-pill" data-action="close-bubble-folder" aria-label="收起文件夹"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div class="rule"></div><div class="open-note"><i></i>颜色对应气泡 · 当前显示词不算错字</div><div class="items">${items}</div><div class="lip2"></div></div>`;
  }

  /** Dormant quick suggestions use their own smaller folder beneath the ordinary one. */
  private renderDormantQuickFolder(view: FormalView): string {
    const dormant = this.quickEntries.filter((entry) => !entry.enabled);
    const caps = dormant.slice(0, 4).map((entry, index) => {
      const color = entry.color && /^#[0-9a-fA-F]{3,8}$/.test(entry.color) ? entry.color : entry.row === 2 ? "#f5b85c" : "#55c6c0";
      return `<button type="button" tabindex="-1" class="v12-folder-cap p${index + 1}" style="--c:${color}" data-action="restore-dormant-quick" data-quick="${esc(entry.id)}" title="点选恢复快捷建议：${esc(entry.target)}" aria-label="恢复停用快捷建议 ${esc(entry.target)}"></button>`;
    }).join("");
    const alone = view.state.managedActivation === true ? "" : " v12-quick-folder-top";
    const icon = `<div class="v12-folder v12-folder-compact v12-quick-folder${alone}${this.quickFolderOpen ? " is-open" : ""}" data-quick-folder aria-label="停用快捷建议文件夹"><span class="tab"></span><span class="frame"></span><span class="bunch">${caps}</span><span class="lip"></span><span class="badge">${dormant.length}</span><button type="button" tabindex="-1" data-layer-key="folder:quick" class="v12-folder-toggle" data-action="toggle-quick-folder" aria-expanded="${this.quickFolderOpen}" title="停用快捷建议文件夹：点击展开；露出的颜色可直接点选恢复"></button></div>`;
    if (!this.quickFolderOpen) return icon;
    const items = dormant.length
      ? dormant.map((entry) => {
        const color = entry.color && /^#[0-9a-fA-F]{3,8}$/.test(entry.color) ? entry.color : entry.row === 2 ? "#f5b85c" : "#55c6c0";
        const glyph = entry.origin === "auto" ? "✦" : entry.origin === "manual" ? "＋" : "◈";
        return `<button type="button" tabindex="-1" data-layer-key="drawer:quick:${esc(entry.id)}" class="v12-dormant-item" style="--c:${color}" data-action="restore-dormant-quick" data-quick="${esc(entry.id)}" title="点选恢复快捷建议，保留原行位与颜色"><span class="dot"></span><span class="word">${glyph} ${esc(entry.target)}</span></button>`;
      }).join("")
      : '<div class="v12-dormant-empty">文件夹是空的</div>';
    return `${icon}<div class="v12-folder-drawer v12-quick-folder-drawer" role="dialog" aria-label="停用快捷建议"><div class="otab"></div><div class="ohead"><span class="ficon" style="color:#8ce6e0;font-size:16px">◈</span><span class="otitle">停用快捷建议 <span class="ocount">${dormant.length}</span></span><span class="osub">点选恢复</span><button type="button" tabindex="-1" class="collapse-pill" data-action="close-quick-folder" aria-label="收起快捷建议文件夹"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div class="rule"></div><div class="open-note"><i></i>快捷建议暂存 · 原行位与颜色保留</div><div class="items">${items}</div><div class="lip2"></div></div>`;
  }

  /** Indigo library for shortcut groups not currently in the enabled queue. */
  private renderDormantGroupFolder(view: FormalView): string {
    const state = view.state.shortcutGroups;
    if (!state) return "";
    const dormant = state.groups.filter((group) => state.placements[group.id]?.enabled !== true);
    const colors = ["#a39ae3", "#8b82d9", "#b8adf0", "#7b70c9"];
    const caps = dormant.slice(0, 4).map((group, index) => `<button type="button" tabindex="-1" draggable="false" data-drag-group="${esc(group.id)}" class="v12-folder-cap p${index + 1}" style="--c:${colors[index % colors.length]}" data-action="enable-shortcut-group" data-shortcut-group="${esc(group.id)}" title="启用快捷字符组：${esc(shortcutGroupName(group))}" aria-label="启用快捷字符组 ${esc(shortcutGroupName(group))}"></button>`).join("");
    const alone = view.state.managedActivation === true ? "" : " v12-group-folder-top";
    const icon = `<div class="v12-folder v12-folder-compact v12-group-folder${alone}${this.groupFolderOpen ? " is-open" : ""}" data-shortcut-group-folder aria-label="停用快捷字符组文件夹"><span class="tab"></span><span class="frame"></span><span class="bunch">${caps}</span><span class="lip"></span><span class="badge">${dormant.length}</span><button type="button" tabindex="-1" class="v12-folder-toggle" data-action="toggle-group-folder" aria-expanded="${this.groupFolderOpen}" title="快捷字符组文件夹：这里保存已关闭的组；点击展开，或直接拖入气泡栏启用"></button></div>`;
    if (!this.groupFolderOpen) return icon;
    const items = dormant.length ? dormant.map((group) => `<button type="button" tabindex="-1" draggable="false" data-drag-group="${esc(group.id)}" class="v12-dormant-item v12-group-dormant-item" data-action="enable-shortcut-group" data-shortcut-group="${esc(group.id)}" title="拖入气泡栏或点击启用，按位置自动编号"><span class="x-placeholder">x</span><span class="word">${esc(shortcutGroupName(group))}</span></button>`).join("") : '<div class="v12-dormant-empty">文件夹是空的</div>';
    return `${icon}<div class="v12-folder-drawer v12-group-folder-drawer" role="dialog" aria-label="停用快捷字符组"><div class="otab"></div><div class="ohead"><span class="ficon" style="color:#d8d1ff;font-size:16px">⌘</span><span class="otitle">快捷字符组 <span class="ocount">${dormant.length}</span></span><span class="osub">x = 已关闭，暂不参与快捷键</span><button type="button" tabindex="-1" class="collapse-pill" data-action="close-group-folder" aria-label="收起快捷字符组文件夹"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div class="rule"></div><div class="open-note"><i></i>关闭的组不占快捷键 · 启用后按气泡位置自动编号</div><div class="items">${items}</div><div class="lip2"></div></div>`;
  }

  private bindShortcutGroupDrag(): void {
    const dropZone = (zone: HTMLElement) => {
      zone.addEventListener("dragover", (event) => { if (event.dataTransfer?.types.includes("application/x-v12-group-drag")) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } });
      zone.addEventListener("drop", (event) => {
        event.preventDefault(); event.stopPropagation();
        try {
          const data = JSON.parse(event.dataTransfer?.getData("application/x-v12-group-drag") ?? "") as { id?: unknown };
          const state = this.currentView?.state.shortcutGroups;
          if (!state || typeof data.id !== "string" || !state.groups.some((g) => g.id === data.id)) return;
          const id = data.id; const old = state.placements[id];
          const remaining = shortcutGroupQueue(state).filter((item) => item.group.id !== id);
          this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: state.activeId === id ? (remaining[0]?.group.id ?? null) : state.activeId, placements: { ...state.placements, [id]: { enabled: false, row: old?.row ?? 0, x: old?.x ?? 8, ...(old?.color ? { color: old.color } : {}) } } } });
        } catch { /* not a group drag */ }
      });
    };
    const folder = this.functionPane.querySelector<HTMLElement>(".v12-group-folder");
    if (folder) dropZone(folder);
    const drawer = this.functionPane.querySelector<HTMLElement>(".v12-group-folder-drawer");
    if (drawer) dropZone(drawer);
    this.functionPane.querySelectorAll<HTMLElement>("[data-drag-group]").forEach((item) => {
      item.addEventListener("pointerdown", this.handleGroupPointerDown);
      item.addEventListener("pointermove", this.handleGroupPointerMove);
      item.addEventListener("pointerup", this.handleGroupPointerUp);
      item.addEventListener("pointercancel", this.handleGroupPointerUp);
      item.addEventListener("dragstart", (event) => { event.dataTransfer?.setData("application/x-v12-group-drag", JSON.stringify({ id: item.dataset.dragGroup, offsetX: 0 })); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"; });
    });
  }

  private renderAliasTray(view: FormalView): string {
    const items = view.state.aliasItems ?? [];
    const byKey = new Map(items.map((item) => [item.key, item]));
    const pinned = view.state.pinnedAliases ?? [];
    return pinned
      .filter((key) => key !== "ta" && byKey.has(key))
      .map((key) => {
        const item = byKey.get(key)!;
        const title = `${key}：点击循环默认用词（${item.targets.join(" → ")}）；拖动可排序`;
        return `<button class="v12-alias-bubble" type="button" data-action="cycle-alias-default" data-alias="${esc(key)}" title="${esc(title)}">${esc(item.defaultTarget || "—")}</button>`;
      })
      .join("");
  }

  private mountAliasSortable(tray: HTMLElement): void {
    if (tray.children.length < 2) {
      return;
    }
    this.aliasSortable = Sortable.create(tray, {
      animation: 140,
      draggable: ".v12-alias-bubble",
      ghostClass: "v12-alias-ghost",
      chosenClass: "v12-alias-chosen",
      onStart: () => {
        this.aliasJustDragged = true;
      },
      onEnd: (event) => {
        const target = event.to;
        const keys = Array.from(
          target.querySelectorAll<HTMLElement>(".v12-alias-bubble"),
        )
          .map((element) => element.dataset.alias ?? "")
          .filter(Boolean);
        window.setTimeout(() => {
          this.aliasJustDragged = false;
        }, 140);
        if (keys.length > 0) {
          this.dispatch({ type: "set-pinned-aliases", aliases: keys });
        }
      },
    });
  }

  private restorePendingAliasFocus(): void {
    const key = this.pendingAliasFocusKey;
    if (key === null) {
      return;
    }
    this.pendingAliasFocusKey = null;
    const bubbles = Array.from(
      this.functionPane.querySelectorAll<HTMLButtonElement>(
        ".v12-alias-bubble, .v12-bubble.is-alias",
      ),
    );
    const target = bubbles.find((bubble) => bubble.dataset.alias === key);
    if (target) {
      target.focus();
    } else {
      this.editor.focusEditor();
    }
  }

  private renderModal(): void {
    if (this.modal === null) {
      this.modalRoot.innerHTML = "";
      return;
    }
    if (this.modal === "help") {
      this.modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><div class="modal modal-help" role="dialog" aria-modal="true" aria-label="帮助与操作表"><h3>操作指南</h3><p>直接在输入框里打字。下表说明如何移动位置、选择替换词，以及把内容写入编辑器。按 <kbd>Esc</kbd> 关闭帮助。</p><table class="v12-help-table"><thead><tr><th>想做什么</th><th>怎么操作</th><th>说明</th></tr></thead><tbody><tr><td>移动光标</td><td><kbd>←</kbd> / <kbd>→</kbd></td><td>「字符」模式按单字移动，「Token」模式按词移动。</td></tr><tr><td>切换移动单位</td><td><kbd>Ctrl</kbd>+<kbd>←/→</kbd> 或 <kbd>F2</kbd></td><td>Ctrl 临时反转当前移动粒度，普通与核对标记各阶段均生效；F2/顶部「字符 / Token」改默认设置。<kbd>Shift</kbd>+<kbd>←/→</kbd> 始终按字符选择。</td></tr><tr><td>抓取移动</td><td><kbd>Ctrl+Shift</kbd>+<kbd>←/→</kbd></td><td>抓取当前 Token 或选区并移动；一次 <kbd>Ctrl+Z</kbd> 可撤销。</td></tr><tr><td>撤销 / 重做</td><td><kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> 或 <kbd>Ctrl+Shift+Z</kbd></td><td>输入、替换、默认人称切换等按步骤撤销。</td></tr><tr><td>在输入栈换行定位</td><td><kbd>↑</kbd> / <kbd>↓</kbd></td><td>移到上一行或下一行的行首；空行也会停靠，不会移动外部编辑器。</td></tr><tr><td>移动外部编辑器</td><td><kbd>Alt+↑/↓</kbd>、<kbd>Shift+↑/↓</kbd></td><td><kbd>Alt+↑/↓</kbd> 移动外部编辑器的当前行；<kbd>Shift+↑/↓</kbd> 在外部编辑器中按行选择。</td></tr><tr><td>删除当前字符左侧的字</td><td><kbd>Alt+Backspace</kbd></td><td>例：<code>魍魉|</code> → <code>魉|</code>，保留紧邻光标的字；普通与核对标记各阶段均继承，折叠光标有效。</td></tr><tr><td>删除左侧 / 右侧单位</td><td><kbd>Backspace</kbd> / <kbd>Delete</kbd></td><td>删除默认跟随移动粒度，点「Backspace：…」可独立固定；设置侧栏的「跟随移动」开关可恢复联动。</td></tr><tr><td>反转删除粒度</td><td><kbd>Ctrl+Backspace</kbd> / <kbd>Ctrl+Delete</kbd></td><td>全局临时反转当前删除粒度：字符↔Token；不再触发旧稿覆写。</td></tr><tr><td>核对标记处理中：替换旧内容</td><td><kbd>Shift+Backspace</kbd> / <kbd>Shift+Delete</kbd></td><td>只在红色处理窗口、无选区时：分别把光标左侧/右侧待覆写段标为旧稿；覆写完按 Space 结算（先自动替换），Enter 只结算。有选区时继承原生删除/剪切；窗口外 Shift+Backspace 同 Backspace，Shift+Delete 无操作。</td></tr><tr><td>核对标记红区门控</td><td><kbd>Space</kbd> / <kbd>Enter</kbd> / <kbd>F3</kbd></td><td>开放围栏 Space 进入处理窗口；处理窗口 Space 自动替换并结算、Enter 只结算不提交；红区外干净尾部 Enter 才写入。开放围栏内普通编辑（含 Ctrl 反转、抓取）与普通模式一致，删空自动回待命。</td></tr><tr><td>核对标记窗口右端回环</td><td>窗口最右端再按 <kbd>→</kbd> 或 <kbd>Ctrl+→</kbd></td><td>回到窗口起点，仍在处理窗口内；不结算、不写历史。Shift+方向仍只做选择。</td></tr><tr><td>切换错误模式</td><td><kbd>F3</kbd> 或「普通 / 核对标记」</td><td>核对标记模式用红色标出待检查的文字。</td></tr><tr><td>替换普通锚点</td><td>右键高亮词，选择目标词</td><td>任何同拼音词都会高亮；普通锚点也可放到气泡。同拼音气泡会把该词置顶。</td></tr><tr><td>使用别名</td><td>点击候选，或左键点击别名气泡</td><td>别名气泡左键循环默认用词；候选与当前词相同的会自动隐藏。</td></tr><tr><td>键盘打开替换</td><td>按 <kbd>Tab</kbd> 三次到「替换…」→ <kbd>Enter</kbd></td><td>前三站依次是：移动方式、错误模式、替换…。</td></tr><tr><td>在替换面板内</td><td><kbd>Tab</kbd> / <kbd>Shift+Tab</kbd>，<kbd>Enter</kbd>，<kbd>Backspace</kbd>，<kbd>Esc</kbd></td><td>Tab 选候选；Enter 替换；Backspace 移除当前候选条目（不改正文）；Esc 返回输入框。</td></tr><tr><td>核对标记窗口自动替换</td><td>窗口内按 <kbd>Space</kbd> 正常结束</td><td>进阶模式第三行的气泡会替换窗口内命中的文字；<kbd>Enter</kbd> 只结束窗口，不自动替换。</td></tr><tr><td>撤销自动替换</td><td>右键任意气泡</td><td>只有自动替换仍是最近一步时才撤销，并恢复替换前的文字。</td></tr><tr><td>摆放 / 停用气泡</td><td>在进阶模式拖动气泡</td><td>横向自由摆放，纵向吸附三行；拖到垃圾桶即停用。左侧栏可设置颜色、启用和隐式。</td></tr><tr><td>停用与隐式</td><td>左侧「替换配置」或配置前缀</td><td><code>#</code> 停用；<code>_</code> 允许后台隐式生效；<code>#_</code> 停用且保留隐式声明；无前缀为显式。</td></tr><tr><td>写入 / 换行</td><td><kbd>Enter</kbd></td><td>非空帧写出到目标编辑器并清空；空帧写入换行。再按 Tab 会离开本工具。</td></tr><tr><td>更多说明</td><td><kbd>Esc</kbd> 或「关闭」</td><td>关闭本帮助并回到输入框。左侧「工作区设置」可管理隐式匹配与核对标记自动替换总开关。</td></tr></tbody></table><p class="v12-help-note">新手模式不显示可摆放的气泡面板，底部固定的「他」按钮仍可使用；进阶模式才显示三行气泡与自动替换区。气泡颜色、启用与隐式在左侧「替换配置」设置。</p><div class="modal-actions"><button class="proto-btn" type="button" data-action="close-modal">关闭</button></div></div></div>`;
      return;
    }
    this.modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><div class="modal" role="dialog" aria-modal="true" aria-label="更多"><h3>更多</h3><p>切换界面布局，或打开操作指南。</p><div class="modal-actions"><button class="proto-btn" type="button" data-action="set-layout" data-value="novice">新手模式</button><button class="proto-btn" type="button" data-action="set-layout" data-value="advanced">进阶模式</button><button class="proto-btn" type="button" data-action="help">操作指南</button><button class="proto-btn" type="button" data-action="close-modal">关闭</button></div></div></div>`;
  }

  private refreshHint(): void {
    const view = this.currentView;
    if (!view) {
      this.hintEl.hidden = true;
      return;
    }
    const info = this.hintInfo(view);
    if (!info) {
      this.hintEl.hidden = true;
      return;
    }
    const viewportRect = this.editor.viewport.getBoundingClientRect();
    const range = this.document.createRange();
    // Locate the focused match's DOM text through the same offset utilities
    // used by EditorSurface's underlay.
    const walker = this.document.createTreeWalker(this.editor.content, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let startNode: Text | null = null;
    let startOffset = 0;
    let endNode: Text | null = null;
    let endOffset = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const length = node.data.length;
      if (!startNode && offset + length >= info.row.match.start) {
        startNode = node;
        startOffset = Math.max(0, info.row.match.start - offset);
      }
      if (!endNode && offset + length >= info.row.match.end) {
        endNode = node;
        endOffset = Math.max(0, info.row.match.end - offset);
        break;
      }
      offset += length;
    }
    if (!startNode || !endNode) {
      this.hintEl.hidden = true;
      return;
    }
    try {
      range.setStart(startNode, Math.min(startOffset, startNode.data.length));
      range.setEnd(endNode, Math.min(endOffset, endNode.data.length));
    } catch {
      this.hintEl.hidden = true;
      return;
    }
    const rects = Array.from(range.getClientRects()).filter(
      (rect) => rect.width > 0 && rect.height > 0,
    );
    const rect = rects[0] ?? range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      this.hintEl.hidden = true;
      return;
    }
    this.hintEl.hidden = false;
    this.hintEl.innerHTML = `<span class="arrow">↗</span>${esc(info.target)}`;
    const desiredLeft = rect.left + rect.width / 2 - viewportRect.left;
    const halfHint = (this.hintEl.offsetWidth || 0) / 2;
    const minLeft = halfHint + 2;
    const maxLeft = Math.max(minLeft, viewportRect.width - halfHint - 2);
    this.hintEl.style.left = `${Math.min(Math.max(desiredLeft, minLeft), maxLeft)}px`;
    this.hintEl.style.top = `${Math.max(0, rect.top - viewportRect.top - 23)}px`;
  }

  private handleResize = (): void => {
    this.editor.ensureCaretVisible();
    this.editor.refreshUnderlay();
    this.refreshHint();
    if (this.ctrlHintHeld) this.positionCtrlHintBar();
  };

  private candidateButtons(): HTMLButtonElement[] {
    return Array.from(
      this.candidatePane.querySelectorAll<HTMLButtonElement>(".cand"),
    );
  }

  private openReplacePanel(): void {
    this.replacePanelOpen = true;
    this.pendingReplaceFocusIndex = null;
    this.candidatePane.classList.add("replace-panel-active");
    const buttons = this.candidateButtons();
    if (buttons.length > 0) {
      buttons[0]?.focus();
    } else {
      this.candidatePane.focus();
    }
  }

  private closeReplacePanel(refocusEditor = true): void {
    if (!this.replacePanelOpen) {
      return;
    }
    this.replacePanelOpen = false;
    this.pendingReplaceFocusIndex = null;
    this.candidatePane.classList.remove("replace-panel-active");
    if (refocusEditor) {
      this.editor.focusEditor();
    }
  }

  private restoreReplacePanelFocus(): void {
    this.candidatePane.classList.toggle("replace-panel-active", this.replacePanelOpen);
    if (!this.replacePanelOpen || this.pendingReplaceFocusIndex === null) {
      return;
    }
    const index = this.pendingReplaceFocusIndex;
    this.pendingReplaceFocusIndex = null;
    const buttons = this.candidateButtons();
    if (buttons.length === 0) {
      this.candidatePane.focus();
      return;
    }
    buttons[Math.min(index, buttons.length - 1)]?.focus();
  }

  private restorePendingSegFocus(): void {
    const kind = this.pendingSegFocus;
    if (kind === null) {
      return;
    }
    this.pendingSegFocus = null;
    const active = this.functionPane.querySelector<HTMLButtonElement>(
      `.seg[data-seg="${kind}"] .seg-item.active`,
    );
    active?.focus();
  }

  /** Arrow keys move inside a segmented radiogroup; the group is one Tab stop. */
  private readonly handleRootKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const segButton = target?.closest?.(".seg-item") as HTMLButtonElement | null;
    const group = segButton?.closest?.(".seg") as HTMLElement | null;
    const kind = group?.dataset.seg;
    if (!segButton || !group || (kind !== "edit" && kind !== "error")) {
      return;
    }
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>(".seg-item"));
    const currentIndex = buttons.indexOf(segButton);
    let nextIndex = currentIndex < 0 ? 0 : currentIndex;
    if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = buttons.length - 1;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (nextIndex - 1 + buttons.length) % buttons.length;
    } else {
      nextIndex = (nextIndex + 1) % buttons.length;
    }
    const next = buttons[nextIndex];
    if (!next) {
      return;
    }
    this.pendingSegFocus = kind;
    const value = next.dataset.value;
    if (kind === "edit" && (value === "character" || value === "token")) {
      this.dispatch({ type: "set-edit-mode", mode: value });
    } else if (kind === "error" && (value === "normal" || value === "high")) {
      this.dispatch({ type: "set-error-mode", mode: value });
    }
  };

  /**
   * Global capture keys:
   * - modal Escape (even after focus moved to a panel button);
   * - replacement-panel focus trap (Tab), Backspace dismiss, Escape exit.
   */
  private readonly handleGlobalKeyDown = (event: KeyboardEvent): void => {
    if (this.composing || event.isComposing) {
      return;
    }
    if (this.aliasSettingsKey !== null) {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); this.closeAliasSettings();
      } else if (event.key === "Tab") {
        event.preventDefault(); event.stopPropagation();
        const controls = this.aliasEditorControls();
        if (controls.length === 0) return;
        const current = controls.indexOf(this.document.activeElement as HTMLElement);
        const next = controls[(Math.max(0, current) + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]!;
        next.focus({ preventScroll: true });
      }
      return;
    }
    if (this.bubbleLayerActive) {
      if (event.key === "Tab") {
        event.preventDefault(); event.stopPropagation(); this.moveBubbleLayerFocus(event.shiftKey ? -1 : 1); return;
      }
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (this.bubbleFolderOpen || this.quickFolderOpen) {
          const key = this.bubbleFolderOpen ? "folder:ordinary" : "folder:quick";
          this.bubbleFolderOpen = false; this.quickFolderOpen = false; this.bubbleLayerKey = key;
          const view = this.currentView;
          if (view) this.renderFunctionPane(view);
          this.focusBubbleLayer();
        } else this.exitBubbleLayer();
        return;
      }
      if (event.key === "F2" && !event.ctrlKey && !event.altKey) {
        const alias = (this.document.activeElement as HTMLElement | null)?.closest?.(".v12-bubble.is-alias") as HTMLElement | null;
        const aliasKey = alias?.dataset.alias ?? "";
        if (aliasKey) { event.preventDefault(); event.stopPropagation(); this.openAliasSettings(aliasKey); }
        return;
      }
    }
    if (event.key === "Escape" && (this.quickMenuOpen || this.voiceMenuOpen)) {
      event.preventDefault();
      event.stopPropagation();
      this.quickMenuOpen = false;
      this.voiceMenuOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      this.editor.focusEditor();
      return;
    }
    if (
      event.key === "Escape" &&
      this.contextMenuEl &&
      !this.contextMenuEl.hidden
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.closeContextMenu();
      this.editor.focusEditor();
      return;
    }
    if (this.modal !== null) {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.modal = null;
      this.renderModal();
      this.editor.focusEditor();
      return;
    }
    if (this.handleQuickHotkey(event)) {
      return;
    }
    if (!this.replacePanelOpen) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeReplacePanel(true);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const buttons = this.candidateButtons();
      if (buttons.length === 0) {
        this.candidatePane.focus();
        return;
      }
      let index = buttons.indexOf(this.document.activeElement as HTMLButtonElement);
      if (index < 0) {
        index = event.shiftKey ? 0 : -1;
      }
      index = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      buttons[index]?.focus();
      return;
    }
    if (event.key === "Backspace") {
      const active = this.document.activeElement as HTMLElement | null;
      const button = active?.closest?.(".cand") as HTMLElement | null;
      if (!button || !this.candidatePane.contains(button)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const buttons = this.candidateButtons();
      const index = Math.max(0, buttons.indexOf(button as HTMLButtonElement));
      const matchId = button.dataset.match ?? "";
      if (!matchId) {
        return;
      }
      this.pendingReplaceFocusIndex = index;
      this.dispatch({ type: "dismiss-match", matchId });
    }
  };

  /**
   * Ctrl+1/2/3 replace with the visible candidate of the focused replacement
   * entry; Ctrl+4 dismisses that entry; Ctrl+5…= send configured ordinary
   * strings into the stack. All are consumed even when they are a no-op, so
   * VS Code zoom/workbench shortcuts cannot leak through.
   */
  private handleQuickHotkey(event: KeyboardEvent): boolean {
    const ctrl = event.ctrlKey || event.metaKey;
    if (!ctrl || event.altKey || event.shiftKey) return false;
    const view = this.currentView;
    if (!view) return false;
    const key = event.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault(); event.stopPropagation();
      const groups = view.state.shortcutGroups;
      if (groups) this.dispatch({ type: "cycle-shortcut-group", direction: key === "ArrowDown" ? 1 : -1 });
      this.editor.focusEditor();
      return true;
    }
    if (key === "1" || key === "2" || key === "3" || key === "4") {
      event.preventDefault();
      event.stopPropagation();
      const row = (view.queue ?? []).find(
        (candidate) => candidate.match.id === view.state.focusMatchId,
      );
      if (!row) return true;
      if (key === "4") {
        this.dispatch({ type: "dismiss-match", matchId: row.match.id });
        return true;
      }
      const chosen = this.visibleCandidates(row)[Number(key) - 1];
      if (!chosen) return true;
      if (this.replacePanelOpen) this.closeReplacePanel(false);
      this.dispatch({
        type: "choose-candidate",
        matchId: row.match.id,
        targetIndex: chosen.index,
      });
      this.editor.focusEditor();
      return true;
    }
    if (["5", "6", "7", "8", "9", "0", "-", "="].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      const text = view.state.quickSymbols?.[key] ?? "";
      if (text.length > 0) {
        this.dispatch({ type: "insert-text", text });
        this.editor.focusEditor();
      }
      return true;
    }
    return false;
  }

  private closeContextMenu(): void {
    if (!this.contextMenuEl) {
      return;
    }
    this.contextMenuEl.hidden = true;
    this.contextMenuEl.innerHTML = "";
    delete this.contextMenuEl.dataset.matchId;
    this.contextMenuSignature = null;
  }

  private contextMenuSignatureFor(match: ReplacementMatch): string {
    return [match.id, match.text, match.item.kind, ...match.item.targets].join(
      "\u0001",
    );
  }

  private openContextMenu(match: ReplacementMatch, x: number, y: number): void {
    if (!this.contextMenuEl) {
      return;
    }
    const options = match.item.targets
      .map((text, index) => ({ text, index }))
      .filter((option) => option.text !== match.text);
    if (options.length === 0) {
      this.closeContextMenu();
      return;
    }
    const label = match.item.kind === "normal" ? "锚点替换" : "别名替换";
    this.contextMenuEl.innerHTML = `<div class="v12-context-title">${label} · ${esc(match.text)}</div>${options
      .map(
        (option) =>
          `<button type="button" role="menuitem" class="v12-context-item" data-action="context-replace" data-match="${esc(match.id)}" data-index="${option.index}">替换为「${esc(option.text)}」</button>`,
      )
      .join("")}`;
    this.contextMenuEl.hidden = false;
    this.contextMenuEl.dataset.matchId = match.id;
    this.contextMenuSignature = this.contextMenuSignatureFor(match);
    const rect = this.contextMenuEl.getBoundingClientRect();
    const left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 4));
    this.contextMenuEl.style.left = `${left}px`;
    this.contextMenuEl.style.top = `${top}px`;
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    const bubble = (event.target as Element | null)?.closest?.(".v12-bubble") as HTMLElement | null;
    if (bubble && this.functionPane.contains(bubble)) {
      event.preventDefault();
      event.stopPropagation();
      this.undoLastAutoReplacement();
      return;
    }
    if (this.contextMenuEl?.contains(event.target as Node)) {
      event.preventDefault();
      return;
    }
    const view = this.currentView;
    if (!view) {
      return;
    }
    const matchId = this.editor.hitTestMatchAtPoint(event.clientX, event.clientY);
    if (!matchId) {
      this.closeContextMenu();
      return;
    }
    const match = view.state.matches.find((candidate) => candidate.id === matchId);
    if (!match) {
      this.closeContextMenu();
      return;
    }
    const hasOption = match.item.targets.some((target) => target !== match.text);
    if (!hasOption) {
      this.closeContextMenu();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.openContextMenu(match, event.clientX, event.clientY);
  };

  private readonly handleDocumentMouseDown = (event: MouseEvent): void => {
    if (
      this.contextMenuEl &&
      !this.contextMenuEl.hidden &&
      !this.contextMenuEl.contains(event.target as Node)
    ) {
      this.closeContextMenu();
    }
  };

  private readonly handleRootFocusIn = (event: FocusEvent): void => {
    if (!this.bubbleLayerActive || this.aliasSettingsKey !== null) return;
    const target = (event.target as HTMLElement | null)?.closest?.("[data-layer-key]") as HTMLElement | null;
    if (target?.dataset.layerKey) this.bubbleLayerKey = target.dataset.layerKey;
  };

  private bubbleDragAllowed(event: PointerEvent): HTMLElement | null {
    if (event.button !== 0) return null;
    const target = event.target as HTMLElement | null;
    const bubble = target?.closest?.(".v12-bubble, .v12-folder-cap, .v12-dormant-item") as HTMLElement | null;
    return bubble && this.functionPane.contains(bubble) ? bubble : null;
  }

  /** Pointer-captured dragging for group bubbles and dormant indigo items. */
  private readonly handleGroupPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.groupDrag) return;
    const target = event.target as Element | null;
    const node = target?.closest?.(".v12-group-bubble[data-shortcut-group], [data-drag-group]") as HTMLElement | null;
    const state = this.currentView?.state.shortcutGroups;
    if (!node || !state || !this.functionPane.contains(node)) return;
    const fromFolder = node.dataset.dragGroup !== undefined;
    const id = fromFolder ? node.dataset.dragGroup ?? "" : node.dataset.shortcutGroup ?? "";
    if (!state.groups.some((g) => g.id === id)) return;
    const rect = node.getBoundingClientRect(); const old = state.placements[id];
    this.groupDrag = { pointerId: event.pointerId, id, node, fromFolder, startX: event.clientX, startY: event.clientY, originX: old?.x ?? 8, offsetX: Math.max(0, event.clientX - rect.left), moved: false };
    try { node.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }
    event.preventDefault(); event.stopPropagation();
  };

  private groupFolderHit(clientX: number, clientY: number): boolean {
    for (const el of this.functionPane.querySelectorAll<HTMLElement>(".v12-group-folder, .v12-group-folder-drawer")) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return true;
    }
    return false;
  }

  private readonly handleGroupPointerMove = (event: PointerEvent): void => {
    const drag = this.groupDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX; const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true; drag.node.classList.add("is-dragging");
    if (drag.fromFolder) {
      drag.node.style.transform = `translate(${dx}px, ${dy}px) scale(1.08)`;
      drag.node.classList.toggle("is-trashing", this.groupFolderHit(event.clientX, event.clientY));
      return;
    }
    const panel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const x = Math.max(2, Math.min(Math.max(2, panel.clientWidth - drag.node.offsetWidth - 2), Math.round(drag.originX + dx)));
    // Group bubbles may occupy only rows 0 and 1. Row 2 is deliberately unreachable.
    const row = Math.max(0, Math.min(1, Math.round((event.clientY - rect.top - drag.node.offsetHeight / 2) / 22)));
    drag.node.style.left = `${x}px`; drag.node.style.top = `${row * 22}px`;
    drag.node.dataset.dragX = String(x); drag.node.dataset.dragRow = String(row);
    const overFolder = this.groupFolderHit(event.clientX, event.clientY);
    drag.node.classList.toggle("is-trashing", overFolder);
    this.functionPane.querySelector(".v12-group-folder")?.classList.toggle("is-drop-target", overFolder);
  };

  private readonly handleGroupPointerUp = (event: PointerEvent): void => {
    const drag = this.groupDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.groupDrag = null; drag.node.classList.remove("is-dragging", "is-trashing");
    this.functionPane.querySelector(".v12-group-folder")?.classList.remove("is-drop-target");
    try { drag.node.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    if (!drag.moved) return; // preserve normal click activation/enable
    this.suppressBubbleClick = true; window.setTimeout(() => { this.suppressBubbleClick = false; }, 240);
    event.preventDefault(); event.stopPropagation();
    const state = this.currentView?.state.shortcutGroups; if (!state) return;
    const panel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    const rect = panel?.getBoundingClientRect();
    const overFolder = this.groupFolderHit(event.clientX, event.clientY);
    const old = state.placements[drag.id];
    if (drag.fromFolder) {
      drag.node.style.transform = "";
      if (!rect || overFolder || event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom + 22) return;
      const row = Math.max(0, Math.min(1, Math.floor((event.clientY - rect.top) / 22))) as 0 | 1;
      const x = Math.max(2, Math.round(event.clientX - rect.left - Math.min(drag.offsetX, 24)));
      this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: state.activeId && state.placements[state.activeId]?.enabled ? state.activeId : drag.id, placements: { ...state.placements, [drag.id]: { enabled: true, row, x, ...(old?.color ? { color: old.color } : {}) } } } });
      return;
    }
    if (overFolder) {
      const remaining = shortcutGroupQueue(state).filter((item) => item.group.id !== drag.id);
      this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: state.activeId === drag.id ? (remaining[0]?.group.id ?? null) : state.activeId, placements: { ...state.placements, [drag.id]: { enabled: false, row: old?.row ?? 0, x: old?.x ?? 8, ...(old?.color ? { color: old.color } : {}) } } } });
      return;
    }
    if (!rect || event.clientX < rect.left - 12 || event.clientX > rect.right + 12 || event.clientY < rect.top - 8 || event.clientY > rect.bottom + 8) {
      const view = this.currentView; if (view) this.renderFunctionPane(view); return;
    }
    const row = Math.max(0, Math.min(1, Math.round((event.clientY - rect.top - drag.node.offsetHeight / 2) / 22))) as 0 | 1;
    const x = Math.max(2, Math.round(drag.originX + event.clientX - drag.startX));
    const clampedX = Math.max(2, Math.min(Math.max(2, (panel?.clientWidth ?? 505) - drag.node.offsetWidth - 2), x));
    this.dispatch({ type: "set-shortcut-groups", state: { ...state, placements: { ...state.placements, [drag.id]: { enabled: true, row, x: clampedX, ...(old?.color ? { color: old.color } : {}) } } } });
  };

  private trashContainsPoint(clientX: number, clientY: number): boolean {
    const folder = this.functionPane.querySelector<HTMLElement>("[data-bubble-folder]");
    if (!folder) return false;
    const rect = folder.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  private readonly handleRootPointerDown = (event: PointerEvent): void => {
    const bubble = this.bubbleDragAllowed(event);
    if (!bubble) return;
    const view = this.currentView;
    if (!view) return;
    const identity = bubble.dataset.bubble ?? "";
    const placement = (view.state.bubbleLayout ?? {})[identity];
    if (!identity || !placement) return;
    this.bubbleDrag = {
      pointerId: event.pointerId,
      identity,
      startX: event.clientX,
      startY: event.clientY,
      originX: placement.x,
      originRow: placement.row,
      node: bubble,
      moved: false,
    };
    try {
      bubble.setPointerCapture(event.pointerId);
    } catch {
      // ignore browsers without pointer capture for this element
    }
    event.preventDefault();
  };

  private readonly handleRootPointerMove = (event: PointerEvent): void => {
    const drag = this.bubbleDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) {
      return;
    }
    drag.moved = true;
    const panel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const maxX = Math.max(0, panel.clientWidth - drag.node.offsetWidth - 2);
    const x = Math.max(0, Math.min(maxX, Math.round(drag.originX + event.clientX - drag.startX)));
    const row = Math.max(
      0,
      Math.min(2, Math.round((event.clientY - rect.top - drag.node.offsetHeight / 2) / 22)),
    );
    if (drag.node.matches(".v12-folder-cap, .v12-dormant-item")) {
      drag.node.style.transform = `translate(${event.clientX - drag.startX}px, ${event.clientY - drag.startY}px) scale(1.18)`;
      drag.node.classList.add("is-dragging");
      return;
    }
    drag.node.style.left = `${x}px`;
    drag.node.style.top = `${row * 22}px`;
    drag.node.dataset.dragX = String(x);
    drag.node.dataset.dragRow = String(row);
    const overTrash = this.trashContainsPoint(event.clientX, event.clientY);
    drag.node.classList.toggle("is-trashing", overTrash);
    this.functionPane.querySelector("[data-bubble-folder]")?.classList.toggle("is-drop-target", overTrash);
  };

  private readonly handleRootPointerUp = (event: PointerEvent): void => {
    const drag = this.bubbleDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.bubbleDrag = null;
    const panel = this.functionPane.querySelector<HTMLElement>(".v12-bubble-panel");
    this.functionPane.querySelector("[data-bubble-folder]")?.classList.remove("is-drop-target");
    drag.node.classList.remove("is-trashing");
    try {
      drag.node.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const fromFolder = drag.node.matches(".v12-folder-cap, .v12-dormant-item");
    if (!drag.moved) {
      if (fromFolder) drag.node.classList.remove("is-dragging");
      return;
    }
    this.suppressBubbleClick = true;
    window.setTimeout(() => {
      this.suppressBubbleClick = false;
    }, 220);
    const view = this.currentView;
    if (!view) return;
    if (fromFolder) {
      drag.node.style.transform = "";
      drag.node.classList.remove("is-dragging");
      const fnRect = this.functionPane.getBoundingClientRect();
      const overFunction = event.clientX >= fnRect.left && event.clientX <= fnRect.right && event.clientY >= fnRect.top && event.clientY <= fnRect.bottom;
      const folderEl = this.functionPane.querySelector<HTMLElement>("[data-bubble-folder]");
      const fRect = folderEl?.getBoundingClientRect();
      const backInsideFolder = fRect ? event.clientX >= fRect.left && event.clientX <= fRect.right && event.clientY >= fRect.top && event.clientY <= fRect.bottom : false;
      if (!overFunction || backInsideFolder || !panel) return;
      const rect = panel.getBoundingClientRect();
      const maxX = Math.max(0, panel.clientWidth - 48);
      const x = Math.max(0, Math.min(maxX, Math.round(event.clientX - rect.left)));
      const row = Math.max(0, Math.min(2, Math.round((event.clientY - rect.top - 10) / 22)));
      const layout = { ...(view.state.bubbleLayout ?? {}) };
      const placement = layout[drag.identity];
      if (placement) layout[drag.identity] = { ...placement, row: row as 0 | 1 | 2, x };
      this.dispatch({ type: "set-bubble-entry-enabled", identity: drag.identity, enabled: true });
      if (placement) this.dispatch({ type: "set-bubble-layout", layout });
      return;
    }
    if (this.trashContainsPoint(event.clientX, event.clientY)) {
      this.dispatch({
        type: "set-bubble-entry-enabled",
        identity: drag.identity,
        enabled: false,
      });
      return;
    }
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const maxX = Math.max(0, panel.clientWidth - drag.node.offsetWidth - 2);
    const x = Math.max(
      0,
      Math.min(maxX, Math.round(drag.originX + event.clientX - drag.startX)),
    );
    const row = Math.max(
      0,
      Math.min(2, Math.round((event.clientY - rect.top - drag.node.offsetHeight / 2) / 22)),
    );
    const layout = { ...(view.state.bubbleLayout ?? {}) };
    const placement = layout[drag.identity];
    if (!placement) return;
    layout[drag.identity] = { ...placement, row: row as 0 | 1 | 2, x };
    this.dispatch({ type: "set-bubble-layout", layout });
  };

  private undoLastAutoReplacement(): void {
    this.dispatch({ type: "undo-last-auto-replacement" });
  }

  private handleRootClick = (event: Event): void => {
    const target = event.target as Element | null;
    const button = target?.closest?.("[data-action]") as HTMLElement | null;
    if (!button) {
      if (this.aliasSettingsKey !== null && !target?.closest?.("[data-alias-editor]")) {
        this.closeAliasSettings();
        return;
      }
      if (this.bubbleLayerActive && !target?.closest?.("[data-layer-key]")) {
        this.bubbleLayerActive = false;
        this.bubbleLayerKey = null;
        this.bubbleFolderOpen = false;
        this.quickFolderOpen = false;
        return;
      }
      if (this.quickMenuOpen || this.voiceMenuOpen) {
        this.quickMenuOpen = false;
        this.voiceMenuOpen = false;
        const view = this.currentView;
        if (view) this.renderFunctionPane(view);
      }
      return;
    }
    const action = button.dataset.action;
    if (this.suppressBubbleClick && (action === "enable-shortcut-group" || action === "toggle-group-folder")) return;
    if (!action) {
      return;
    }
    if (action === "enter-bubble-layer") {
      if (this.bubbleLayerActive) this.exitBubbleLayer(); else this.enterBubbleLayer();
      return;
    }
    if (action === "close-alias-editor") {
      this.closeAliasSettings();
      return;
    }
    if (action === "alias-editor-group") {
      const key = button.dataset.aliasKey ?? "";
      if (key) this.openAliasSettings(key);
      return;
    }
    if (action === "alias-editor-default") {
      const aliasKey = button.dataset.aliasKey ?? "";
      const target = button.dataset.target ?? "";
      if (aliasKey && target) this.dispatch({ type: "set-alias-default", aliasKey, target });
      return;
    }
    if (this.bubbleLayerActive && !["cycle-alias-default", "toggle-bubble-folder", "close-bubble-folder", "restore-dormant-bubble", "toggle-quick-folder", "close-quick-folder", "restore-dormant-quick"].includes(action)) {
      this.bubbleLayerActive = false;
      this.bubbleLayerKey = null;
    }
    if (action === "toggle-quick-menu") {
      this.quickMenuOpen = !this.quickMenuOpen;
      this.voiceMenuOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "toggle-voice-menu") {
      if (this.currentView?.state.errorMode !== "high") return;
      this.voiceMenuOpen = !this.voiceMenuOpen;
      this.quickMenuOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "close-quick-menu" || action === "close-voice-menu") {
      this.quickMenuOpen = false;
      this.voiceMenuOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "toggle-voice-suite") {
      this.voiceSettings.enabled = !this.voiceSettings.enabled;
      this.applyVoiceSuite();
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "set-voice-punctuation") {
      const value = button.dataset.value;
      if (value === "keep" || value === "clear") {
        this.voiceSettings.punctuation = value;
        this.applyVoiceSuite();
        const view = this.currentView;
        if (view) this.renderFunctionPane(view);
      }
      return;
    }
    if (action === "set-voice-numbers") {
      const value = button.dataset.value;
      if (value === "keep" || value === "chinese") {
        this.voiceSettings.numbers = value;
        this.applyVoiceSuite();
        const view = this.currentView;
        if (view) this.renderFunctionPane(view);
      }
      return;
    }
    if (action === "quick-menu-cycle" || action === "quick-menu-trash" || action === "quick-menu-restore") {
      const id = button.dataset.id ?? "";
      if (action === "quick-menu-cycle") {
        const entry = this.quickEntries.find((item) => item.id === id);
        if (entry) this.client.moveQuickSuggestion?.(id, { row: ((entry.row + 1) % 3) as 0 | 1 | 2, x: entry.x, ...(entry.color ? { color: entry.color } : {}) });
      } else if (action === "quick-menu-trash") {
        this.client.trashQuickSuggestion?.(id);
      } else {
        this.client.restoreQuickSuggestion?.(id);
      }
      return;
    }
    if (this.quickMenuOpen || this.voiceMenuOpen) {
      this.quickMenuOpen = false;
      this.voiceMenuOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
    }
    if (this.suppressBubbleClick) {
      return;
    }
    if (action === "noop-bubble") {
      return;
    }
    if (action === "context-replace") {
      const matchId = button.dataset.match ?? "";
      const index = Number(button.dataset.index);
      this.closeContextMenu();
      if (matchId && Number.isInteger(index)) {
        this.closeReplacePanel(false);
        this.dispatch({ type: "choose-candidate", matchId, targetIndex: index });
      }
      this.editor.focusEditor();
      return;
    }
    this.closeContextMenu();
    if (action === "cycle-alias-default") {
      if (this.aliasJustDragged) {
        return;
      }
      const aliasKey = button.dataset.alias ?? "";
      if (aliasKey) {
        this.pendingAliasFocusKey = aliasKey;
        this.dispatch({ type: "cycle-alias-default", aliasKey });
      }
      return;
    }
    if (action === "open-replace-panel") {
      this.openReplacePanel();
      return;
    }
    if (action === "toggle-bubble-folder") {
      this.bubbleFolderOpen = !this.bubbleFolderOpen;
      this.quickFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "close-bubble-folder") {
      this.bubbleFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "toggle-quick-folder") {
      this.quickFolderOpen = !this.quickFolderOpen;
      this.bubbleFolderOpen = false;
      this.groupFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "close-quick-folder") {
      this.quickFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "restore-dormant-quick") {
      event.stopPropagation();
      const id = button.dataset.quick ?? "";
      if (id) this.client.restoreQuickSuggestion?.(id);
      return;
    }
    if (action === "toggle-group-folder") {
      this.groupFolderOpen = !this.groupFolderOpen;
      this.bubbleFolderOpen = false;
      this.quickFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "close-group-folder") {
      this.groupFolderOpen = false;
      const view = this.currentView;
      if (view) this.renderFunctionPane(view);
      return;
    }
    if (action === "enable-shortcut-group") {
      event.stopPropagation();
      const view = this.currentView;
      const state = view?.state.shortcutGroups;
      const id = button.dataset.shortcutGroup ?? "";
      if (state && id && state.groups.some((g) => g.id === id)) {
        const old = state.placements[id];
        this.dispatch({ type: "set-shortcut-groups", state: { ...state, activeId: state.activeId && state.placements[state.activeId]?.enabled ? state.activeId : id, placements: { ...state.placements, [id]: { enabled: true, row: old?.row ?? 0, x: old?.x ?? 8, ...(old?.color ? { color: old.color } : {}) } } } });
      }
      return;
    }
    if (action === "restore-dormant-bubble") {
      event.stopPropagation();
      const identity = button.dataset.bubble ?? "";
      if (identity) {
        this.dispatch({ type: "set-bubble-entry-enabled", identity, enabled: true });
      }
      return;
    }
    if (this.replacePanelOpen && action !== "choose-candidate") {
      this.closeReplacePanel(false);
    }
    if (action === "choose-candidate") {
      const matchId = button.dataset.match ?? "";
      const index = Number(button.dataset.index);
      if (matchId && Number.isInteger(index)) {
        this.closeReplacePanel(false);
        this.dispatch({ type: "choose-candidate", matchId, targetIndex: index });
      }
      this.editor.focusEditor();
      return;
    }
    if (action === "set-edit-mode") {
      const value = button.dataset.value;
      if (value === "character" || value === "token") {
        this.dispatch({ type: "set-edit-mode", mode: value });
      }
      this.editor.focusEditor();
      return;
    }
    if (action === "set-error-mode") {
      const value = button.dataset.value;
      if (value === "normal" || value === "high") {
        this.dispatch({ type: "set-error-mode", mode: value });
      }
      this.editor.focusEditor();
      return;
    }
    if (action === "cycle-backspace") {
      const current = this.currentView?.state.backspaceSuite;
      this.dispatch({
        type: "set-backspace-suite",
        suite:
          current === "character" ? "token-boundary" : "character",
      });
      this.editor.focusEditor();
      return;
    }
    if (action === "cycle-pronoun") {
      this.dispatch({ type: "cycle-default-pronoun" });
      this.editor.focusEditor();
      return;
    }
    if (action === "undo") {
      this.dispatch({ type: "undo" });
      this.editor.focusEditor();
      return;
    }
    if (action === "enter") {
      this.dispatch({ type: "press-enter" });
      this.editor.focusEditor();
      return;
    }
    if (action === "help" || action === "more") {
      this.modal = action;
      this.renderModal();
      return;
    }
    if (action === "close-modal") {
      if (target === button || action === "close-modal") {
        this.modal = null;
        this.renderModal();
        this.editor.focusEditor();
      }
      return;
    }
    if (action === "set-layout") {
      const value = button.dataset.value;
      if (value === "novice" || value === "novice-full" || value === "advanced") {
        this.modal = null;
        this.setLayout(value);
        if (this.currentView) {
          this.renderChrome(this.currentView);
        }
        this.refreshHint();
        this.client.setUiProfile?.(value);
        this.editor.focusEditor();
      }
      return;
    }
  };

  private sendNativeAdopt(text: string, selection: TextSelection): void {
    this.pendingNativeText = text;
    this.pendingNativeAdjustment = this.currentView?.state.window !== null;
    this.dispatch({
      type: "adopt-text",
      text,
      start: selection.start,
      end: selection.end,
    });
  }

  private syncNativeInput(): void {
    if (this.composing) {
      return;
    }
    const { text, selection } = this.editor.readTextAndSelection();
    if (!selection) {
      return;
    }
    this.sendNativeAdopt(text, selection);
  }

  private readonly handleCompositionStart = (): void => {
    const state = this.currentView?.state;
    if (state) {
      const start = Math.min(state.cursor, state.selectionAnchor ?? state.cursor);
      const end = Math.max(state.cursor, state.selectionAnchor ?? state.cursor);
      this.quickBeforeComposition = { text: state.text, start, end };
    }
    this.hideQuickSuggestions();
    this.composing = true;
    this.editor.setComposing(true);
  };

  private readonly handleCompositionUpdate = (): void => {
    // Native composition owns the range; do not rebuild until commit.
  };

  private readonly handleCompositionEnd = (): void => {
    queueMicrotask(() => {
      if (this.disposed) {
        return;
      }
      this.composing = false;
      this.editor.setComposing(false);
      this.syncNativeInput();
      this.detectReleasedLatin();
    });
  };

  /** Observer only: called after a real IME composition has finally ended. */
  private detectReleasedLatin(): void {
    const before = this.quickBeforeComposition;
    this.quickBeforeComposition = null;
    if (!before || this.disposed) return;
    const { text, selection } = this.editor.readTextAndSelection();
    if (!selection || selection.start !== selection.end) return;
    const prefix = before.text.slice(0, before.start);
    const suffix = before.text.slice(before.end);
    if (!text.startsWith(prefix) || !text.endsWith(suffix) || text.length < prefix.length + suffix.length) return;
    const raw = text.slice(prefix.length, text.length - suffix.length);
    if (!/^[A-Za-z]+$/.test(raw)) return;
    const query = this.client.queryQuickSuggestions;
    if (typeof query !== "function") return;
    const start = prefix.length;
    const end = start + raw.length;
    const sequence = ++this.quickSequence;
    void query.call(this.client, raw).then((candidates) => {
      if (this.disposed || sequence !== this.quickSequence) return;
      const state = this.currentView?.state;
      if (!state || state.text.slice(start, end) !== raw) return;
      if (candidates.length === 0) { this.hideQuickSuggestions(); return; }
      this.showQuickSuggestions(raw, start, end, candidates);
    }).catch(() => { if (sequence === this.quickSequence) this.hideQuickSuggestions(); });
  }

  private hideQuickSuggestions(): void {
    this.quickSequence++;
    this.quickActive = null;
    this.quickCandidates = [];
    this.quickPage = 0;
    if (this.quickPopup) this.quickPopup.hidden = true;
  }

  private showQuickSuggestions(raw: string, start: number, end: number, candidates: readonly import("../../quickSuggestions/query").QuickSuggestionCandidate[]): void {
    if (!this.quickPopup) {
      const popup = this.document.createElement("div");
      popup.className = "v12-quick-suggestions";
      popup.setAttribute("role", "listbox");
      popup.setAttribute("aria-label", "快捷建议");
      popup.style.cssText = "position:fixed;left:0;top:0;z-index:10000;width:max-content;max-width:calc(100vw - 16px);padding:4px 7px;border:1px solid #3d4654;border-radius:7px;background:#1b1e26;color:#e6e8ee;box-shadow:0 4px 18px rgba(0,0,0,.38);font:12px system-ui,'Microsoft YaHei UI',sans-serif";
      this.appEl.appendChild(popup);
      this.quickPopup = popup;
    }
    const popup = this.quickPopup;
    popup.replaceChildren();
    popup.hidden = false;
    this.quickActive = { raw, start, end };
    this.quickCandidates = candidates;
    this.quickPage = 0;
    this.renderQuickSuggestionsPage(raw);
  }

  private quickPageCount(): number {
    return Math.max(1, Math.ceil(this.quickCandidates.length / V12FormalUi.QUICK_PAGE_SIZE));
  }

  private setQuickCaptureEnabled(enabled: boolean): void {
    this.quickCaptureEnabled = enabled;
    try { this.document.defaultView?.localStorage.setItem("v12.quickCaptureEnabled", String(enabled)); } catch { /* per-session fallback */ }
    this.client.saveGlobalPreferences?.({ quickCaptureEnabled: enabled });
    if (this.quickActive) this.renderQuickSuggestionsPage(this.quickActive.raw);
  }

  private renderQuickSuggestionsPage(raw: string): void {
    const popup = this.quickPopup;
    if (!popup || !this.quickActive) return;
    popup.replaceChildren();
    popup.hidden = false;
    const pageCount = this.quickPageCount();
    this.quickPage = Math.max(0, Math.min(this.quickPage, pageCount - 1));
    const offset = this.quickPage * V12FormalUi.QUICK_PAGE_SIZE;
    const pageItems = this.quickCandidates.slice(offset, offset + V12FormalUi.QUICK_PAGE_SIZE);
    if (this.layout !== "advanced") {
      const guide = this.document.createElement("div");
      guide.className = "v12-novice-candidate-guide";
      guide.textContent = `候选词 · 拼音 ${raw} · 第${this.quickPage + 1}组，共${pageCount}组 · 记住这个词：${this.quickCaptureEnabled ? "开" : "关"}`;
      guide.style.cssText = "margin:0 2px 3px;color:#b9c8d6;font-size:11px";
      popup.appendChild(guide);
    }
    const led = this.document.createElement("button");
    led.type = "button";
    led.className = `v12-quick-capture-led${this.quickCaptureEnabled ? " is-on" : ""}`;
    led.dataset.captureEnabled = String(this.quickCaptureEnabled);
    led.textContent = this.quickCaptureEnabled ? "●" : "○";
    led.setAttribute("aria-pressed", String(this.quickCaptureEnabled));
    led.setAttribute("aria-label", this.quickCaptureEnabled ? "捕获已开启，点击关闭" : "捕获已关闭，点击开启");
    led.title = this.quickCaptureEnabled ? "捕获已开启：选择后加入快捷建议（点击关闭）" : "捕获已关闭：选择只替换文字，不加入快捷建议（点击开启）";
    led.style.cssText = `flex:none;cursor:pointer;border:0;background:transparent;padding:0 1px;line-height:1;font-size:13px;color:${this.quickCaptureEnabled ? "#67e8a5" : "#7c8794"};text-shadow:${this.quickCaptureEnabled ? "0 0 6px rgba(103,232,165,.75)" : "none"}`;
    led.addEventListener("mousedown", (event) => event.preventDefault());
    led.addEventListener("click", (event) => {
      event.preventDefault(); event.stopPropagation();
      this.setQuickCaptureEnabled(!this.quickCaptureEnabled);
    });
    const addRow = (items: typeof pageItems, rowOffset: number, preview: boolean) => {
      const row = this.document.createElement("div");
      row.className = `v12-quick-row ${preview ? "is-next-page" : "is-current-page"}`;
      row.style.cssText = "display:flex;gap:5px;overflow-x:auto;padding-bottom:2px;align-items:center;min-height:24px";
      if (!preview) row.appendChild(led);
      if (preview && items.length === 0) return row;
      if (preview) {
        const marker = this.document.createElement("span");
        marker.className = "v12-quick-next-label";
        marker.textContent = "，▸";
        marker.title = "逗号后的下一页预览（已提前载入，可直接点击）";
        marker.style.cssText = "flex:none;color:#70918f;font-size:10px";
        row.appendChild(marker);
      }
      for (const [pageIndex, candidate] of items.entries()) {
        const button = this.document.createElement("button");
        button.type = "button";
        button.className = `v12-quick-candidate${preview ? " is-preview" : ""}`;
        button.dataset.quickTarget = candidate.target;
        button.dataset.quickRow = preview ? "next" : "current";
        button.dataset.quickIndex = String(rowOffset + pageIndex);
        const tones = (candidate.kind === "lexicon" ? candidate.entry.tones : candidate.tones ?? []).join("");
        const label = `${candidate.kind === "captured" ? "★ " : ""}${candidate.target}${tones ? ` · ${tones}` : ""}`;
        button.textContent = `${pageIndex + 1} ${label}`;
        button.title = candidate.kind === "captured" ? "已捕获快捷建议：优先显示" : "Rime 严格拼音词库（实验声调）";
        button.style.cssText = `flex:none;cursor:pointer;border:1px ${candidate.kind === "captured" ? "solid #55c6c0" : "dashed #596171"};border-radius:12px;background:${candidate.kind === "captured" ? "#173b3b" : "#252a35"};color:${preview ? "#9ba8b3" : "#e6e8ee"};opacity:${preview ? "0.72" : "1"};padding:2px 9px;font:12px system-ui,'Microsoft YaHei UI',sans-serif`;
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.acceptQuickSuggestion(candidate.target);
        });
        row.appendChild(button);
      }
      return row;
    };
    const nextPage = this.quickPage + 1;
    const previewItems = nextPage < pageCount
      ? this.quickCandidates.slice(nextPage * V12FormalUi.QUICK_PAGE_SIZE, (nextPage + 1) * V12FormalUi.QUICK_PAGE_SIZE)
      : [];
    // Even pages highlight the top row; odd pages highlight the bottom row.
    // The other row previews the next page, or stays blank at the last page.
    if (this.quickPage % 2 === 0) {
      popup.appendChild(addRow(pageItems, offset, false));
      if (pageCount > 1) popup.appendChild(addRow(previewItems, nextPage * V12FormalUi.QUICK_PAGE_SIZE, true));
    } else {
      popup.appendChild(addRow(previewItems, nextPage * V12FormalUi.QUICK_PAGE_SIZE, true));
      popup.appendChild(addRow(pageItems, offset, false));
    }
    if (this.layout !== "advanced") {
      const help = this.document.createElement("div");
      help.className = "v12-novice-candidate-help";
      help.textContent = "按数字1–4选择 · 逗号看下一组 · Esc取消";
      help.style.cssText = "margin:3px 2px 0;color:#7e9da2;font-size:10px";
      popup.appendChild(help);
    }
    this.positionQuickPopup(popup);
  }

  /** Anchor the transient window immediately below the current input text caret. */
  private positionQuickPopup(popup: HTMLElement): void {
    const view = this.document.defaultView;
    if (!view) return;
    let rect: DOMRect | null = null;
    const selection = view.getSelection();
    if (selection && selection.rangeCount > 0 && this.editor.content.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);
      const candidate = range.getBoundingClientRect();
      if (candidate.width !== 0 || candidate.height !== 0 || candidate.top !== 0 || candidate.left !== 0) rect = candidate;
    }
    if (!rect) rect = this.editor.content.getBoundingClientRect();
    const margin = 8;
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;
    const left = Math.max(margin, Math.min(rect.left, view.innerWidth - width - margin));
    let top = rect.bottom + 5;
    if (top + height > view.innerHeight - margin) top = Math.max(margin, rect.top - height - 5);
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
  }

  /** Candidate-layer keys only; never active while IME is composing or description input has focus. */
  private handleQuickSuggestionKey(event: KeyboardEvent): boolean {
    if (!this.quickActive || !this.quickPopup || this.quickPopup.hidden) return false;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    if (/^[1-4]$/.test(event.key)) {
      const index = this.quickPage * V12FormalUi.QUICK_PAGE_SIZE + Number(event.key) - 1;
      const candidate = this.quickCandidates[index];
      event.preventDefault(); event.stopPropagation();
      if (candidate) this.acceptQuickSuggestion(candidate.target);
      return true;
    }
    if ((event.key === "," || event.key === "，") && this.quickPageCount() > 1) {
      event.preventDefault(); event.stopPropagation();
      this.quickPage = (this.quickPage + 1) % this.quickPageCount();
      if (this.quickActive) this.renderQuickSuggestionsPage(this.quickActive.raw);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); this.hideQuickSuggestions(); return true;
    }
    return false;
  }

  private acceptQuickSuggestion(target: string): void {
    const active = this.quickActive;
    const state = this.currentView?.state;
    if (!active || !state || state.text.slice(active.start, active.end) !== active.raw) { this.hideQuickSuggestions(); return; }
    this.hideQuickSuggestions();
    const next = state.text.slice(0, active.start) + target + state.text.slice(active.end);
    const cursor = active.start + target.length;
    this.dispatch({ type: "adopt-text", text: next, start: cursor, end: cursor });
    if (this.quickCaptureEnabled) this.client.captureQuickSuggestion?.(active.raw, target);
    this.editor.focusEditor();
  }

  private readonly handleInput = (): void => {
    if (this.composing) {
      return;
    }
    this.syncNativeInput();
  };

  private readonly handleBeforeInput = (event: InputEvent): void => {
    if (this.composing || event.isComposing) {
      return;
    }
    if (event.inputType === "historyUndo") {
      event.preventDefault();
      this.dispatch({ type: "undo" });
      return;
    }
    if (event.inputType === "historyRedo") {
      event.preventDefault();
      this.dispatch({ type: "redo" });
      return;
    }
    if (event.inputType.startsWith("format")) {
      event.preventDefault();
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || this.composing || event.keyCode === 229) {
      return;
    }
    if (this.handleQuickSuggestionKey(event)) return;
    this.hideQuickSuggestions();
    const view = this.currentView;
    const ctrl = event.ctrlKey || event.metaKey;
    const alt = event.altKey;

    if (ctrl) {
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        this.dispatch({ type: event.shiftKey ? "redo" : "undo" });
        return;
      }
      if (key === "y") {
        event.preventDefault();
        this.dispatch({ type: "redo" });
        return;
      }
      if (key === "b" || key === "i" || key === "u") {
        event.preventDefault();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        if (event.shiftKey) {
          // Structural grab/swap is inherited in high-miss standby, H2 and H3.
          this.dispatch({ type: "grab-move", direction });
        } else {
          const unit =
            view?.state.editMode === "character" ? "token" : "char";
          this.dispatch({ type: "move-unit", unit, direction, extend: false });
        }
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        event.stopPropagation();
        // Ctrl is the momentary inverse of the effective deletion unit in
        // every mode. Overwrite is now exclusively Shift+Backspace in H3.
        const unit =
          view?.state.backspaceSuite === "character" ? "token" : "char";
        this.dispatch({ type: "delete-by-unit", direction: -1, unit });
        return;
      }
      if (event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        const unit =
          view?.state.backspaceSuite === "character" ? "token" : "char";
        this.dispatch({ type: "delete-by-unit", direction: 1, unit });
        return;
      }
      return;
    }

    if (alt) {
      if (event.key === "Backspace" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.dispatch({ type: "delete-left-neighbor" });
        return;
      }
      if (
        !event.shiftKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown")
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.client.moveActiveLine?.(event.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }

    const key = event.key;
    if (key === "F2") {
      event.preventDefault();
      event.stopPropagation();
      this.dispatch({
        type: "set-edit-mode",
        mode: view?.state.editMode === "character" ? "token" : "character",
      });
      return;
    }
    if (key === "F3") {
      event.preventDefault();
      event.stopPropagation();
      this.dispatch({
        type: "set-error-mode",
        mode: view?.state.errorMode === "normal" ? "high" : "normal",
      });
      return;
    }
    if (key === "Escape") {
      if (this.modal) {
        event.preventDefault();
        this.modal = null;
        this.renderModal();
        this.editor.focusEditor();
      }
      return;
    }

    switch (key) {
      case "ArrowLeft":
      case "ArrowRight": {
        event.preventDefault();
        event.stopPropagation();
        const direction = key === "ArrowLeft" ? -1 : 1;
        if (event.shiftKey) {
          // Shift is always character selection, in both modes.
          this.dispatch({ type: "move-unit", unit: "char", direction, extend: true });
        } else {
          const unit =
            view?.state.editMode === "character" ? "char" : "token";
          this.dispatch({ type: "move-unit", unit, direction, extend: false });
        }
        return;
      }
      case "ArrowUp":
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          // Preserve Shift+↑/↓ target-editor line selection.
          this.client.moveTargetCursor?.(key === "ArrowUp" ? -1 : 1, true);
        } else {
          // Stack-local vertical navigation lands at the start of a line.
          this.dispatch({ type: "move-line-start", direction: key === "ArrowUp" ? -1 : 1 });
        }
        return;
      case "Backspace":
        event.preventDefault();
        {
          const effective =
            view?.state.backspaceSuite === "character" ? "char" : "token";
          const selected =
            view?.state.selectionAnchor !== null &&
            view?.state.selectionAnchor !== view?.state.cursor;
          if (event.shiftKey) {
            // Shift deletion is a high-miss-only tool. A selection always
            // keeps its ordinary backward-delete behavior, including in H3.
            if (selected) {
              this.dispatch({ type: "delete-by-unit", direction: -1, unit: effective });
            } else if (view?.state.window) {
              this.dispatch({ type: "window-range-overwrite", direction: -1 });
            } else {
              // Native Shift+Backspace is an alias of Delete Left.
              this.dispatch({ type: "delete-by-unit", direction: -1, unit: effective });
            }
          } else {
            this.dispatch({ type: "delete-by-unit", direction: -1, unit: effective });
          }
        }
        return;
      case "Delete":
        if (event.shiftKey) {
          const selected =
            view?.state.selectionAnchor !== null &&
            view?.state.selectionAnchor !== view?.state.cursor;
          if (selected) {
            // Native Cut: let the browser cut the selected text and sync the
            // resulting input back through the normal adopt path.
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (view?.state.window) {
            this.dispatch({ type: "window-range-overwrite", direction: 1 });
          }
          // Outside H3 native Shift+Delete at a collapsed caret is a no-op.
          return;
        }
        event.preventDefault();
        {
          const effective =
            view?.state.backspaceSuite === "character" ? "char" : "token";
          this.dispatch({ type: "delete-by-unit", direction: 1, unit: effective });
        }
        return;
      case "Enter":
        event.preventDefault();
        this.dispatch({ type: "press-enter" });
        return;
      case " ":
        if (event.code === "Space" || key === " ") {
          event.preventDefault();
          this.dispatch({ type: "press-space" });
        }
        return;
      default:
        // Printable keys are routed through the kernel instead of letting
        // contenteditable mutate the segmented DOM. Native insertion after a
        // kernel-rendered gap (for example a trailing space) can move the
        // word before the space, producing "Helloworld " instead of
        // "Hello world". IME composition/keyCode 229 returned early above.
        if (!ctrl && !alt && !event.metaKey && key.length === 1) {
          event.preventDefault();
          this.dispatch({ type: "insert-text", text: key });
        }
        return;
    }
  };

  private readonly handlePaste = (event: ClipboardEvent): void => {
    event.preventDefault();
    if (this.composing) {
      return;
    }
    const rawPlain = event.clipboardData?.getData("text/plain") ?? "";
    // The frame is single-line by contract. A multiline clipboard paste is
    // flattened to spaces instead of silently creating unrenderable in-frame
    // newlines (which also desynced contenteditable's innerText from kernel).
    const plain = rawPlain.replace(/\r\n?/g, "\n").replace(/\n+/g, " ");
    const { text, selection } = this.editor.readTextAndSelection();
    const current =
      selection ??
      (this.currentView ? selectionFromState(this.currentView) : null);
    if (!current || plain.length === 0) {
      return;
    }
    const nextText = text.slice(0, current.start) + plain + text.slice(current.end);
    const cursor = current.start + plain.length;
    this.sendNativeAdopt(nextText, {
      start: cursor,
      end: cursor,
      focusAtStart: false,
    });
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (this.replacePanelOpen) {
      this.closeReplacePanel(false);
    }
    this.pendingMousePressPosition =
      event.button === 0 && !this.composing
        ? this.editor.offsetAtPoint(event.clientX, event.clientY)
        : null;
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (this.composing) {
      return;
    }
    const matchId = this.editor.hitTestMatchAtPoint(event.clientX, event.clientY);
    if (matchId === this.hoveredMatchId) {
      return;
    }
    this.hoveredMatchId = matchId;
    this.refreshHint();
  };

  private readonly handleMouseLeave = (): void => {
    if (this.hoveredMatchId === null) {
      return;
    }
    this.hoveredMatchId = null;
    this.refreshHint();
  };

  private readonly handleMouseUp = (event: MouseEvent): void => {
    const position = this.pendingMousePressPosition;
    this.pendingMousePressPosition = null;
    if (position === null || event.button !== 0) {
      return;
    }
    const selection = this.editor.readSelection();
    if (selection && selection.start !== selection.end) {
      return;
    }
    const matchId = this.editor.hitTestMatchAtPoint(event.clientX, event.clientY);
    this.dispatch({ type: "mouse-press", position });
    this.dispatch({ type: "set-selection", start: position, end: position });
    if (matchId) {
      this.dispatch({ type: "focus-match", matchId });
    }
  };

  private readonly handleSelectionChange = (): void => {
    if (this.disposed || this.composing || this.pendingNativeText !== null) {
      return;
    }
    const view = this.currentView;
    if (!view || !this.editor.isFocused) {
      return;
    }
    const { text, selection } = this.editor.readTextAndSelection();
    if (!selection) {
      return;
    }
    if (text !== view.state.text) {
      return;
    }
    const current = selectionFromState(view);
    if (sameSelection(selection, current)) {
      return;
    }
    this.dispatch({
      type: "set-selection",
      start: selection.start,
      end: selection.end,
      focusAtStart: selection.focusAtStart,
    });
  };
}

export async function mountV12Ui(
  root: HTMLElement,
  client: KernelClient,
  options: V12MountOptions = {},
): Promise<V12FormalUi> {
  const ui = new V12FormalUi(root, client, {
    preferences: (() => { try { return root.dataset.v12Preferences ? JSON.parse(decodeURIComponent(root.dataset.v12Preferences)) : undefined; } catch { return undefined; } })(),
    layout:
      options.layout ??
      (() => {
        const requested = root.dataset.v12Layout || new URLSearchParams(window.location.search).get("layout");
        return requested === "advanced" || requested === "novice-full" ? requested : "novice";
      })(),
    showDevBar: options.showDevBar ?? !hasVsCodeApi(),
  });
  await ui.ready;
  return ui;
}
