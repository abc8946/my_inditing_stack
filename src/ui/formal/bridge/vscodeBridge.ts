import type { HostToWebviewMessage } from "../../../extension/messages";
import type { UiProfile } from "../../../extension/workspaceUiConfig";
import type { FormalView } from "../../../projection/formalView";
import type { QuickSuggestionCandidate } from "../../../quickSuggestions/query";
import type { QuickSuggestion } from "../../../quickSuggestions/store";
import type { KernelClient, KernelCommand } from "./kernelClient";

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

function acquireApi(): VsCodeApi | null {
  const candidate = (window as Window & { acquireVsCodeApi?: () => VsCodeApi })
    .acquireVsCodeApi;
  return typeof candidate === "function" ? candidate() : null;
}

/**
 * Webview adapter. It only serializes commands and receives FormalView
 * snapshots from the extension host, which owns the InputStackSession.
 */
export class VscodeBridge implements KernelClient {
  saveGlobalPreferences(patch: { voice?: { enabled: boolean; punctuation: "keep" | "clear"; numbers: "keep" | "chinese" }; quickCaptureEnabled?: boolean }): void {
    this.api.postMessage({ type: "save-global-preferences", ...patch });
  }
  private readonly api: VsCodeApi;
  private readonly listeners = new Set<(view: FormalView) => void>();
  private latestView: FormalView | null = null;
  private initialResolver: ((view: FormalView) => void) | null = null;
  private copyResolver: ((ok: boolean) => void) | null = null;
  private copyTimer: number | null = null;
  private readonly quickQueries = new Map<number, (candidates: QuickSuggestionCandidate[]) => void>();
  private quickQuerySequence = 0;
  private readonly quickListeners = new Set<(entries: QuickSuggestion[]) => void>();

  constructor() {
    const api = acquireApi();
    if (!api) {
      throw new Error("VS Code webview API is unavailable");
    }
    this.api = api;
    window.addEventListener("message", this.handleMessage);
    window.addEventListener("focus", this.handleWindowFocus);
    window.addEventListener("blur", this.handleWindowBlur);
  }

  getInitialView(): Promise<FormalView> {
    if (this.latestView) {
      return Promise.resolve(this.latestView);
    }
    return new Promise<FormalView>((resolve) => {
      this.initialResolver = resolve;
      this.api.postMessage({ type: "ready", focused: document.hasFocus() });
    });
  }

  subscribe(listener: (view: FormalView) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  send(command: KernelCommand): void {
    this.api.postMessage({ type: "command", command });
  }

  queryQuickSuggestions(raw: string, tones?: number[]): Promise<QuickSuggestionCandidate[]> {
    const requestId = ++this.quickQuerySequence;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => { this.quickQueries.delete(requestId); resolve([]); }, 4000);
      this.quickQueries.set(requestId, (candidates) => { window.clearTimeout(timer); resolve(candidates); });
      this.api.postMessage({ type: "quick-suggestions-query", requestId, raw, ...(tones ? { tones } : {}) });
    });
  }

  captureQuickSuggestion(source: string, target: string): void {
    this.api.postMessage({ type: "quick-suggestions-capture", source, target });
  }
  moveQuickSuggestion(id: string, placement: { row: 0 | 1 | 2; x?: number; color?: string }): void {
    this.api.postMessage({ type: "quick-suggestions-move", id, ...placement });
  }
  restoreQuickSuggestion(id: string): void {
    this.api.postMessage({ type: "quick-suggestions-restore", id });
  }
  trashQuickSuggestion(id: string): void {
    this.api.postMessage({ type: "quick-suggestions-trash", id });
  }
  subscribeQuickSuggestions(listener: (entries: QuickSuggestion[]) => void): () => void {
    this.quickListeners.add(listener);
    return () => { this.quickListeners.delete(listener); };
  }

  moveActiveLine(direction: -1 | 1): void {
    this.api.postMessage({ type: "move-active-line", direction });
  }

  moveTargetCursor(direction: -1 | 1, select: boolean): void {
    this.api.postMessage({ type: "move-target-cursor", direction, select });
  }

  setUiProfile(profile: UiProfile): void {
    this.api.postMessage({ type: "set-ui-profile", profile });
  }

  copyStateCard(): Promise<boolean> {
    this.finishCopy(false);
    return new Promise<boolean>((resolve) => {
      this.copyResolver = resolve;
      // The extension host owns the system clipboard; it replies with
      // state-card-copied. Keep a timeout so a disposed view never hangs.
      this.copyTimer = window.setTimeout(() => this.finishCopy(false), 3000);
      this.api.postMessage({ type: "copy-state-card" });
    });
  }

  private finishCopy(ok: boolean): void {
    if (this.copyTimer !== null) {
      window.clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
    const resolve = this.copyResolver;
    this.copyResolver = null;
    resolve?.(ok);
  }

  dispose(): void {
    window.removeEventListener("message", this.handleMessage);
    window.removeEventListener("focus", this.handleWindowFocus);
    window.removeEventListener("blur", this.handleWindowBlur);
    this.listeners.clear();
    this.initialResolver = null;
    this.finishCopy(false);
  }

  private readonly handleMessage = (
    event: MessageEvent<HostToWebviewMessage>,
  ): void => {
    const message = event.data;
    if (!message || typeof message !== "object") {
      return;
    }
    if (message.type === "error") {
      console.error("输入栈宿主错误", message.message);
      return;
    }
    if (message.type === "state-card-copied") {
      this.finishCopy(message.ok === true);
      return;
    }
    if (message.type === "quick-suggestions-result") {
      const resolve = this.quickQueries.get(message.requestId);
      this.quickQueries.delete(message.requestId);
      resolve?.(message.candidates ?? []);
      return;
    }
    if (message.type === "quick-suggestions-state") {
      for (const listener of this.quickListeners) listener(message.entries);
      return;
    }
    if (message.type !== "view") {
      return;
    }

    this.latestView = message.view;
    for (const listener of this.listeners) {
      listener(message.view);
    }
    const resolve = this.initialResolver;
    this.initialResolver = null;
    this.quickQueries.clear();
    this.quickListeners.clear();
    resolve?.(message.view);
  };

  /**
   * The host shows the optional target-editor decoration only while the input
   * stack itself has keyboard focus. These messages are advisory UI hints;
   * they never change document or kernel state.
   */
  private readonly handleWindowFocus = (): void => {
    this.api.postMessage({ type: "preview-focus", focused: true });
  };

  private readonly handleWindowBlur = (): void => {
    this.api.postMessage({ type: "preview-focus", focused: false });
  };
}
