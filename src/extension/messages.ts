import type { KernelCommand } from "../ui/formal/bridge/kernelClient";
import type { FormalView } from "../projection/formalView";
import type { QuickSuggestionCandidate } from "../quickSuggestions/query";
import type { QuickSuggestion } from "../quickSuggestions/store";
import type { UiProfile } from "./workspaceUiConfig";

export type WebviewToHostMessage =
  | { type: "ready"; focused?: boolean }
  | { type: "preview-focus"; focused: boolean }
  | { type: "command"; command: KernelCommand }
  | { type: "move-active-line"; direction: -1 | 1 }
  | { type: "move-target-cursor"; direction: -1 | 1; select: boolean }
  | { type: "set-ui-profile"; profile: UiProfile }
  | { type: "copy-state-card" }
  | { type: "quick-suggestions-query"; requestId: number; raw: string; tones?: number[] }
  | { type: "quick-suggestions-capture"; source: string; target: string }
  | { type: "quick-suggestions-move"; id: string; row: 0 | 1 | 2; x?: number; color?: string }
  | { type: "quick-suggestions-trash"; id: string }
  | { type: "quick-suggestions-restore"; id: string };

export type HostToWebviewMessage =
  | { type: "view"; view: FormalView }
  | { type: "error"; message: string }
  | { type: "state-card-copied"; ok: boolean; error?: string }
  | { type: "quick-suggestions-result"; requestId: number; candidates: QuickSuggestionCandidate[]; error?: string }
  | { type: "quick-suggestions-state"; entries: QuickSuggestion[] };
