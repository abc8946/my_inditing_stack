import type { BackspaceSuite, EditMode, ErrorMode, StateUnit } from "../../../kernel";
import type { FormalView } from "../../../projection/formalView";
import type { QuickSuggestionCandidate } from "../../../quickSuggestions/query";
import type { QuickSuggestion } from "../../../quickSuggestions/store";
import type { UiProfile } from "../../../extension/workspaceUiConfig";

export type KernelCommand =
  | { type: "adopt-text"; text: string; start: number; end: number }
  | { type: "set-selection"; start: number; end: number; focusAtStart?: boolean }
  | { type: "mouse-press"; position: number }
  | { type: "move"; direction: -1 | 1; extend: boolean }
  | { type: "move-unit"; unit: StateUnit; direction: -1 | 1; extend: boolean }
  | { type: "move-line-start"; direction: -1 | 1 }
  | { type: "grab-move"; direction: -1 | 1 }
  | { type: "window-range-overwrite"; direction: -1 | 1 }
  | { type: "insert-text"; text: string }
  | { type: "delete-backward" }
  | { type: "delete-by-unit"; direction: -1 | 1; unit: StateUnit }
  | { type: "delete-left-neighbor" }
  | { type: "delete-forward" }
  | { type: "select-next-candidate" }
  | { type: "select-previous-candidate" }
  | { type: "focus-match"; matchId: string }
  | { type: "choose-candidate"; matchId: string; targetIndex: number }
  | { type: "dismiss-match"; matchId: string }
  | { type: "cycle-default-pronoun" }
  | { type: "cycle-alias-default"; aliasKey: string }
  | { type: "set-alias-default"; aliasKey: string; target: string }
  | { type: "set-pinned-aliases"; aliases: string[] }
  | {
      type: "set-bubble-layout";
      layout: Record<string, { row: 0 | 1 | 2; x: number; color?: string }>;
    }
  | { type: "set-implicit-matches-enabled"; enabled: boolean }
  | { type: "set-high-miss-auto-replace-enabled"; enabled: boolean }
  | { type: "set-quick-symbols"; quickSymbols: Record<string, unknown> }
  | { type: "set-shortcut-groups"; state: unknown }
  | { type: "cycle-shortcut-group"; direction: -1 | 1 }
  | { type: "set-voice-suite"; enabled: boolean; punctuation: "keep" | "clear"; numbers: "keep" | "chinese" }
  | { type: "set-bubble-entry-enabled"; identity: string; enabled: boolean }
  | { type: "confirm-replacement" }
  | { type: "right-click-match"; matchId: string }
  | { type: "persist-alias-default" }
  | { type: "press-enter" }
  | { type: "press-space" }
  | { type: "leave-fence" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "undo-last-auto-replacement" }
  | { type: "clear-frame" }
  | { type: "set-error-mode"; mode: ErrorMode }
  | { type: "set-edit-mode"; mode: EditMode }
  | { type: "set-backspace-suite"; suite: BackspaceSuite }
  | { type: "set-deletion-follows-movement"; enabled: boolean }
  | { type: "set-backspace-inverted"; enabled: boolean }
  | { type: "set-append-trailing-newline"; enabled: boolean }
  | { type: "set-config"; config: string | unknown };

export interface KernelClient {
  saveGlobalPreferences?(patch: { voice?: { enabled: boolean; punctuation: "keep" | "clear"; numbers: "keep" | "chinese" }; quickCaptureEnabled?: boolean }): void;
  getInitialView(): Promise<FormalView>;
  subscribe(listener: (view: FormalView) => void): () => void;
  send(command: KernelCommand): void;
  /** VS Code host only: delegate Alt+Up/Down to native move-current-line. */
  moveActiveLine?(direction: -1 | 1): void;
  /** VS Code host only: delegate plain/Shift Up/Down to target-editor cursor movement. */
  moveTargetCursor?(direction: -1 | 1, select: boolean): void;
  /** VS Code host only: persist the novice/advanced layout profile. */
  setUiProfile?(profile: UiProfile): void;
  /** Full debug snapshot for the "copy state card" action (next kernel only). */
  getDebugStateCard?: () => unknown;
  /** Copy the current debug state card; VS Code delegates to the host clipboard. */
  copyStateCard?: () => Promise<boolean>;
  /** Host-only lazy lexicon query; undefined in pure browser/dev harness. */
  queryQuickSuggestions?: (raw: string, tones?: number[]) => Promise<QuickSuggestionCandidate[]>;
  captureQuickSuggestion?: (source: string, target: string) => void;
  subscribeQuickSuggestions?: (listener: (entries: QuickSuggestion[]) => void) => () => void;
  moveQuickSuggestion?: (id: string, placement: { row: 0 | 1 | 2; x?: number; color?: string }) => void;
  restoreQuickSuggestion?: (id: string) => void;
  trashQuickSuggestion?: (id: string) => void;
  dispose(): void;
}
