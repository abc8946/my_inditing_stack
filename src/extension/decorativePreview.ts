import * as vscode from "vscode";
import type { StateRuntime } from "../kernel";
import type { TargetEditorTracker } from "./targetEditorTracker";

export type DecorativePreviewKind = "after" | "before" | "inlay";

export interface DecorativePreviewSnapshot {
  enabled: boolean;
  focused: boolean;
  viewVisible: boolean;
  visible: boolean;
  kind: DecorativePreviewKind | null;
  text: string;
}

const LIGHT_STYLE = {
  color: "#655da3",
  backgroundColor: "rgba(108, 98, 174, 0.09)",
  textDecoration: "underline dotted",
  margin: "0 2px",
};

const DARK_STYLE = {
  color: "#b9b2ee",
  backgroundColor: "rgba(170, 164, 232, 0.12)",
  textDecoration: "underline dotted",
  margin: "0 2px",
};

/**
 * Turn frame text into a single-line visual label. Decoration attachments
 * cannot faithfully lay out real line breaks, so they are shown as a visible
 * return marker instead. The underlying frame text is never changed.
 */
export function decorativePreviewText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\n/g, " ↵ ").replace(/\t/g, " ");
}

/**
 * Read-only visual echo of the authoritative input frame in the target
 * editor. It uses decorations (and, on an empty line with no non-empty range
 * to decorate, a native inlay hint). It never edits a TextDocument.
 */
export class DecorativePreview implements vscode.Disposable {
  private enabled = false;
  private focused = false;
  private viewVisible = false;
  private disposed = false;
  private afterType: vscode.TextEditorDecorationType | null = null;
  private beforeType: vscode.TextEditorDecorationType | null = null;
  private hintEmitter: vscode.EventEmitter<void> | null = null;
  private hintRegistration: vscode.Disposable | null = null;
  private windowListeners: vscode.Disposable[] = [];
  private shownEditor: vscode.TextEditor | null = null;
  private currentHint: {
    uri: string;
    position: vscode.Position;
    text: string;
  } | null = null;
  private currentKind: DecorativePreviewKind | null = null;
  private currentText = "";

  constructor(
    private readonly runtime: StateRuntime,
    private readonly targetTracker: TargetEditorTracker,
  ) {}

  setEnabled(enabled: boolean): void {
    if (this.disposed || this.enabled === enabled) {
      return;
    }
    this.enabled = enabled;
    if (enabled) {
      this.ensureActivated();
    } else {
      this.clear();
    }
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
  }

  setViewVisible(visible: boolean): void {
    this.viewVisible = visible;
  }

  get snapshot(): DecorativePreviewSnapshot {
    return {
      enabled: this.enabled,
      focused: this.focused,
      viewVisible: this.viewVisible,
      visible: this.currentKind !== null,
      kind: this.currentKind,
      text: this.currentText,
    };
  }

  /**
   * Re-evaluate all eligibility rules and update the visual-only overlay.
   * This method is intentionally free of document edits.
   */
  refresh(): void {
    if (this.disposed) {
      return;
    }
    if (
      !this.enabled ||
      !this.focused ||
      !this.viewVisible ||
      this.runtime.commitPending ||
      this.runtime.activeFence !== null ||
      this.runtime.text.length === 0
    ) {
      this.clear();
      return;
    }

    const target = this.targetTracker.resolve();
    if (!target) {
      this.clear();
      return;
    }
    const { editor, selection } = target;
    const document = editor.document;
    if (document.isClosed) {
      this.clear();
      return;
    }
    if (
      selection.start.line !== selection.end.line ||
      selection.start.character !== selection.end.character
    ) {
      this.clear();
      return;
    }

    const label = decorativePreviewText(this.runtime.text);
    if (label.length === 0) {
      this.clear();
      return;
    }
    if (!this.afterType || !this.beforeType) {
      this.clear();
      return;
    }

    const position = document.validatePosition(selection.active);
    const line = document.lineAt(position.line);

    if (position.character > 0) {
      // Attach after the non-empty line prefix ending at the caret.
      const range = new vscode.Range(
        new vscode.Position(position.line, 0),
        position,
      );
      this.clearHint();
      this.applyDecorations(editor, "after", range, label);
      return;
    }
    if (line.range.end.character > 0) {
      // At the line start there is no prefix; attach before the first suffix.
      const range = new vscode.Range(position, line.range.end);
      this.clearHint();
      this.applyDecorations(editor, "before", range, label);
      return;
    }

    // A decoration range must not be empty. On an empty line/document, use a
    // native inlay hint at the caret as the purely visual fallback.
    this.clearDecorations();
    this.setHint(document.uri.toString(), position, label);
  }

  private ensureActivated(): void {
    if (this.afterType) {
      return;
    }
    this.afterType = vscode.window.createTextEditorDecorationType({
      after: DARK_STYLE,
      light: { after: LIGHT_STYLE },
    });
    this.beforeType = vscode.window.createTextEditorDecorationType({
      before: DARK_STYLE,
      light: { before: LIGHT_STYLE },
    });
    this.hintEmitter = new vscode.EventEmitter<void>();
    const emitter = this.hintEmitter;
    this.hintRegistration = vscode.languages.registerInlayHintsProvider(
      [{ scheme: "file" }, { scheme: "untitled" }],
      {
        onDidChangeInlayHints: emitter.event,
        provideInlayHints: (document, range) => {
          const hint = this.currentHint;
          if (
            this.disposed ||
            !this.enabled ||
            !hint ||
            document.uri.toString() !== hint.uri ||
            !range.contains(hint.position)
          ) {
            return [];
          }
          const result = new vscode.InlayHint(hint.position, hint.text);
          result.tooltip = "未提交预览：装饰预览不会修改文档。";
          result.paddingLeft = false;
          result.paddingRight = false;
          return [result];
        },
      },
    );
    this.windowListeners.push(
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      vscode.window.onDidChangeVisibleTextEditors(() => this.refresh()),
      vscode.window.onDidChangeTextEditorSelection(() => this.refresh()),
    );
  }

  private applyDecorations(
    editor: vscode.TextEditor,
    kind: "after" | "before",
    range: vscode.Range,
    label: string,
  ): void {
    if (!this.afterType || !this.beforeType) {
      return;
    }
    if (this.shownEditor && this.shownEditor !== editor) {
      this.clearDecorations();
    }
    this.shownEditor = editor;
    this.currentKind = kind;
    this.currentText = label;
    const options = {
      range,
      renderOptions:
        kind === "after"
          ? { after: { contentText: label } }
          : { before: { contentText: label } },
    };
    editor.setDecorations(
      kind === "after" ? this.afterType : this.beforeType,
      [options],
    );
    editor.setDecorations(
      kind === "after" ? this.beforeType : this.afterType,
      [],
    );
  }

  private setHint(uri: string, position: vscode.Position, label: string): void {
    const previous = this.currentHint;
    const changed =
      !previous ||
      previous.uri !== uri ||
      previous.position.line !== position.line ||
      previous.position.character !== position.character ||
      previous.text !== label;
    this.currentHint = { uri, position, text: label };
    this.currentKind = "inlay";
    this.currentText = label;
    if (changed) {
      this.hintEmitter?.fire();
    }
  }

  private clearHint(): void {
    if (this.currentHint) {
      this.currentHint = null;
      this.hintEmitter?.fire();
    }
  }

  private clearDecorations(): void {
    if (this.shownEditor) {
      if (this.afterType) {
        this.shownEditor.setDecorations(this.afterType, []);
      }
      if (this.beforeType) {
        this.shownEditor.setDecorations(this.beforeType, []);
      }
      this.shownEditor = null;
    }
  }

  private clear(): void {
    this.clearDecorations();
    this.clearHint();
    this.currentKind = null;
    this.currentText = "";
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.clear();
    this.disposed = true;
    this.enabled = false;
    for (const listener of this.windowListeners) {
      listener.dispose();
    }
    this.windowListeners = [];
    this.hintRegistration?.dispose();
    this.hintRegistration = null;
    this.hintEmitter?.dispose();
    this.hintEmitter = null;
    this.afterType?.dispose();
    this.beforeType?.dispose();
    this.afterType = null;
    this.beforeType = null;
  }
}
