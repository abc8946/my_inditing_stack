import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { StateRuntime, type StateContainer } from "../src/kernel";
import {
  DecorativePreview,
  decorativePreviewText,
} from "../src/extension/decorativePreview";
import { StateSessionHost } from "../src/extension/stateSessionHost";
import type { TargetEditorTracker } from "../src/extension/targetEditorTracker";

const hoisted = vi.hoisted(() => {
  class Position {
    constructor(
      readonly line: number,
      readonly character: number,
    ) {}
  }
  class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position | Range, end?: Position) {
      if (start instanceof Range && end === undefined) {
        this.start = start.start;
        this.end = start.end;
      } else {
        this.start = start as Position;
        this.end = end as Position;
      }
    }
    contains(position: Position): boolean {
      const afterStart =
        position.line > this.start.line ||
        (position.line === this.start.line &&
          position.character >= this.start.character);
      const beforeEnd =
        position.line < this.end.line ||
        (position.line === this.end.line &&
          position.character <= this.end.character);
      return afterStart && beforeEnd;
    }
    get active(): Position {
      return this.end;
    }
  }
  class InlayHint {
    position: Position;
    label: unknown;
    tooltip?: unknown;
    paddingLeft?: boolean;
    paddingRight?: boolean;
    constructor(position: Position, label: unknown) {
      this.position = position;
      this.label = label;
    }
  }
  const state = {
    decorationTypes: [] as Array<{ dispose: ReturnType<typeof vi.fn> }>,
    provider: null as {
      provideInlayHints(
        document: unknown,
        range: Range,
        token?: unknown,
      ): InlayHint[];
    } | null,
    selectionListener: null as ((event: unknown) => void) | null,
  };
  return { Position, Range, InlayHint, state };
});
const FakePosition = hoisted.Position;
const FakeRange = hoisted.Range;
const FakeInlayHint = hoisted.InlayHint;
const mockState = hoisted.state;
type FakePosition = InstanceType<typeof hoisted.Position>;
type FakeRange = InstanceType<typeof hoisted.Range>;
type FakeInlayHint = InstanceType<typeof hoisted.InlayHint>;

vi.mock("vscode", () => ({
  Position: hoisted.Position,
  Range: hoisted.Range,
  InlayHint: hoisted.InlayHint,
  window: {
    showErrorMessage: vi.fn(),
    showWarningMessage: vi.fn(),
    createTextEditorDecorationType: vi.fn(() => {
      const type = { dispose: vi.fn() };
      hoisted.state.decorationTypes.push(type);
      return type;
    }),
    onDidChangeActiveTextEditor: vi.fn(() => ({ dispose() {} })),
    onDidChangeVisibleTextEditors: vi.fn(() => ({ dispose() {} })),
    onDidChangeTextEditorSelection: vi.fn((listener: (event: unknown) => void) => {
      hoisted.state.selectionListener = listener;
      return { dispose() {} };
    }),
  },
  languages: {
    registerInlayHintsProvider: vi.fn((_selector: unknown, provider: unknown) => {
      hoisted.state.provider = provider as NonNullable<
        typeof hoisted.state.provider
      >;
      return { dispose() {} };
    }),
  },
  EventEmitter: class {
    event = () => ({ dispose() {} });
    fire = vi.fn();
    dispose = vi.fn();
  },
  env: {
    clipboard: { writeText: vi.fn(async () => undefined) },
  },
}));

interface FakeDocument {
  uri: { toString(): string };
  isClosed: boolean;
  lines: string[];
  validatePosition(position: FakePosition): FakePosition;
  lineAt(lineNumber: number): {
    text: string;
    range: { start: FakePosition; end: FakePosition };
  };
}

function createDocument(
  lines: string[],
  uri = "file:///article.md",
): FakeDocument {
  return {
    uri: { toString: () => uri },
    isClosed: false,
    lines,
    validatePosition: (position) => {
      const line = Math.min(Math.max(position.line, 0), lines.length - 1);
      const text = lines[line] ?? "";
      return new FakePosition(
        line,
        Math.min(Math.max(position.character, 0), text.length),
      );
    },
    lineAt: (lineNumber) => {
      const text = lines[lineNumber] ?? "";
      return {
        text,
        range: {
          start: new FakePosition(lineNumber, 0),
          end: new FakePosition(lineNumber, text.length),
        },
      };
    },
  };
}

interface PreviewHarness {
  runtime: StateRuntime;
  host: StateSessionHost;
  editor: {
    document: FakeDocument;
    setDecorations: ReturnType<typeof vi.fn>;
  };
  target: {
    selection: FakeRange;
    editor?: unknown;
  };
  deliver(message: unknown): void;
  setVisible(visible: boolean): void;
}

const token = { isCancellationRequested: false };

function createHarness(
  runtime: StateRuntime,
  options: {
    docLines?: string[];
    caret?: [number, number];
    selectTo?: [number, number];
    focused?: boolean;
  } = {},
): PreviewHarness {
  const document = createDocument(options.docLines ?? ["甲乙丙丁"]);
  const editor = { document, setDecorations: vi.fn() };
  const [line, character] = options.caret ?? [0, 0];
  const target = {
    selection: new FakeRange(
      new FakePosition(line, character),
      new FakePosition(line, character),
    ),
  };
  if (options.selectTo) {
    target.selection = new FakeRange(
      new FakePosition(line, character),
      new FakePosition(options.selectTo[0], options.selectTo[1]),
    );
  }
  (target as { editor?: unknown }).editor = editor;
  const resolvedTarget = {
    editor,
    selection: target.selection,
  };
  const tracker = {
    resolve: vi.fn(() => {
      resolvedTarget.selection = target.selection;
      return resolvedTarget;
    }),
    commit: vi.fn(async () => true),
  };
  let receive: ((message: unknown) => void) | null = null;
  let visibilityListener: (() => void) | null = null;
  let visible = true;
  const view = {
    get visible() {
      return visible;
    },
    webview: {
      onDidReceiveMessage: (listener: (message: unknown) => void) => {
        receive = listener;
        return { dispose() {} };
      },
      postMessage: vi.fn(async () => true),
    },
    onDidDispose: () => ({ dispose() {} }),
    onDidChangeVisibility: (listener: () => void) => {
      visibilityListener = listener;
      return { dispose() {} };
    },
  } as unknown as vscode.WebviewView;

  const host = new StateSessionHost(
    runtime,
    tracker as unknown as TargetEditorTracker,
    { decorativePreview: true },
  );
  host.attachView(view);
  const deliver = (message: unknown): void => {
    if (!receive) throw new Error("Webview not attached");
    receive(message);
  };
  deliver({ type: "ready", focused: options.focused ?? true });
  return {
    runtime,
    host,
    editor,
    target,
    deliver,
    setVisible(next) {
      visible = next;
      visibilityListener?.();
    },
  };
}

function decorationCalls(
  harness: PreviewHarness,
  typeIndex: 0 | 1,
): unknown[][] {
  const type = mockState.decorationTypes[typeIndex];
  return harness.editor.setDecorations.mock.calls.filter(
    (call: unknown[]) => call[0] === type,
  );
}

function latestNotice(
  harness: PreviewHarness,
  typeIndex: 0 | 1,
): Array<{
  range?: unknown;
  renderOptions?: Record<string, { contentText?: string }>;
}> {
  const calls = decorationCalls(harness, typeIndex);
  return (calls.at(-1)?.[1] ?? []) as Array<{
    range?: unknown;
    renderOptions?: Record<string, { contentText?: string }>;
  }>;
}

describe("decorative preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.decorationTypes.length = 0;
    mockState.provider = null;
    mockState.selectionListener = null;
  });

  it("turns real line breaks into a visible marker without changing the source text", () => {
    expect(decorativePreviewText("甲\r\n乙\t丙\n丁")).toBe("甲 ↵ 乙 丙 ↵ 丁");
    expect(decorativePreviewText("原文")).toBe("原文");
  });

  it("shows an after-caret preview in a normal line without touching the document", () => {
    const runtime = new StateRuntime({
      text: "草稿预览",
      containers: [
        { kind: "token", elements: [{ kind: "token", start: 0, end: 4 }] },
      ],
      cursor: 4,
    });
    const harness = createHarness(runtime, {
      docLines: ["已经写好的正文"],
      caret: [0, 4],
    });

    expect(harness.host.getDecorativePreviewSnapshot()).toMatchObject({
      enabled: true,
      focused: true,
      viewVisible: true,
      visible: true,
      kind: "after",
      text: "草稿预览",
    });
    const notices = latestNotice(harness, 0);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.renderOptions?.after?.contentText).toBe("草稿预览");
    expect(notices[0]?.range).toMatchObject({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 4 },
    });
    expect(latestNotice(harness, 1)).toEqual([]);
    // A preview creates decorations only. There is no editor edit, commit,
    // runtime mutation, or dirtying operation anywhere in this path.
    expect(harness.runtime.text).toBe("草稿预览");
    expect(harness.runtime.commitPending).toBe(false);
    expect(harness.editor).not.toHaveProperty("edit");
  });

  it("uses a before-caret notice at the start of a non-empty line", () => {
    const runtime = new StateRuntime({ text: "前缀", cursor: 2 });
    const harness = createHarness(runtime, {
      docLines: ["正文"],
      caret: [0, 0],
    });
    expect(harness.host.getDecorativePreviewSnapshot().kind).toBe("before");
    const notices = latestNotice(harness, 1);
    expect(notices[0]?.renderOptions?.before?.contentText).toBe("前缀");
    expect(notices[0]?.range).toMatchObject({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 2 },
    });
    expect(latestNotice(harness, 0)).toEqual([]);
  });

  it("falls back to a native inlay hint on an empty line, including an empty document", () => {
    const runtime = new StateRuntime({ text: "新稿", cursor: 2 });
    const harness = createHarness(runtime, { docLines: [""], caret: [0, 0] });
    expect(harness.host.getDecorativePreviewSnapshot()).toMatchObject({
      visible: true,
      kind: "inlay",
      text: "新稿",
    });
    expect(harness.editor.setDecorations).not.toHaveBeenCalled();
    const hints = mockState.provider?.provideInlayHints(
      harness.editor.document,
      new FakeRange(new FakePosition(0, 0), new FakePosition(0, 0)),
      token,
    );
    expect(hints).toHaveLength(1);
    expect(hints?.[0]?.label).toBe("新稿");
    expect(hints?.[0]?.position).toEqual(new FakePosition(0, 0));
    expect(hints?.[0]?.tooltip).toContain("不会修改文档");
  });

  it("hides while the webview is blurred, invisible, or selection is not collapsed", () => {
    const runtime = new StateRuntime({ text: "预览", cursor: 2 });
    const harness = createHarness(runtime, {
      docLines: ["正文"],
      caret: [0, 1],
    });
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(true);

    harness.deliver({ type: "preview-focus", focused: false });
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(false);
    expect(latestNotice(harness, 0)).toEqual([]);

    harness.deliver({ type: "preview-focus", focused: true });
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(true);

    harness.setVisible(false);
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(false);
    harness.setVisible(true);
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(true);

    harness.target.selection = new FakeRange(
      new FakePosition(0, 0),
      new FakePosition(0, 2),
    );
    mockState.selectionListener?.({ textEditor: harness.editor });
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(false);
    expect(latestNotice(harness, 0)).toEqual([]);
  });

  it("hides during a real commit and returns if the target write fails", async () => {
    const runtime = new StateRuntime({ text: "预览", cursor: 2 });
    let resolveCommit: ((ok: boolean) => void) | undefined;
    const doc = createDocument(["正文"]);
    const editor = { document: doc, setDecorations: vi.fn() };
    const target = {
      resolve: vi.fn(() => ({
        editor,
        selection: new FakeRange(new FakePosition(0, 1), new FakePosition(0, 1)),
      })),
      commit: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveCommit = resolve;
          }),
      ),
    };
    let receive: ((message: unknown) => void) | null = null;
    const view = {
      visible: true,
      webview: {
        onDidReceiveMessage: (listener: (message: unknown) => void) => {
          receive = listener;
          return { dispose() {} };
        },
        postMessage: vi.fn(async () => true),
      },
      onDidDispose: () => ({ dispose() {} }),
      onDidChangeVisibility: () => ({ dispose() {} }),
    } as unknown as vscode.WebviewView;
    const host = new StateSessionHost(runtime, target as unknown as TargetEditorTracker, {
      decorativePreview: true,
    });
    host.attachView(view);
    const deliver = (message: unknown): void => {
      const listener = receive as ((message: unknown) => void) | null;
      if (!listener) throw new Error("Webview not attached");
      listener(message);
    };
    deliver({ type: "ready", focused: true });
    expect(host.getDecorativePreviewSnapshot().visible).toBe(true);

    deliver({ type: "command", command: { type: "press-enter" } });
    await vi.waitFor(() =>
      expect(host.getDecorativePreviewSnapshot().visible).toBe(false),
    );
    expect(runtime.commitPending).toBe(true);
    expect(target.commit).toHaveBeenCalledWith("预览\n");

    resolveCommit?.(false);
    await vi.waitFor(() =>
      expect(host.getDecorativePreviewSnapshot().visible).toBe(true),
    );
    expect(runtime.commitPending).toBe(false);
    expect(runtime.text).toBe("预览");

    deliver({ type: "command", command: { type: "press-enter" } });
    await vi.waitFor(() => expect(target.commit).toHaveBeenCalledTimes(2));
    expect(host.getDecorativePreviewSnapshot().visible).toBe(false);
    resolveCommit?.(true);
    await vi.waitFor(() => expect(runtime.text).toBe(""));
    expect(host.getDecorativePreviewSnapshot().visible).toBe(false);
  });

  it("hides for an active high-miss fence and when the preview setting is turned off", () => {
    const fence: StateContainer = {
      kind: "fence",
      elements: [{ kind: "token", start: 0, end: 2 }],
      lifecycle: "open",
    };
    const sentinel: StateContainer = { kind: "sentinel", elements: [] };
    const runtime = new StateRuntime({
      text: "甲乙",
      containers: [fence, sentinel],
      cursor: 2,
    });
    const harness = createHarness(runtime, { docLines: ["正文"], caret: [0, 1] });
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(false);

    harness.host.setDecorativePreviewEnabled(false);
    expect(harness.host.getDecorativePreviewSnapshot()).toMatchObject({
      enabled: false,
      visible: false,
    });
    harness.host.setDecorativePreviewEnabled(true);
    expect(harness.host.getDecorativePreviewSnapshot().visible).toBe(false);
  });

  it("keeps hostile markup as literal single-line decoration text and never edits the document", () => {
    const payload =
      '<img src=x onerror="window.__xss=1">\n<script>window.__xss=2</script>';
    const runtime = new StateRuntime({ text: payload, cursor: payload.length });
    const harness = createHarness(runtime, {
      docLines: ["可信正文"],
      caret: [0, 2],
    });
    const label = decorativePreviewText(payload);
    expect(label).toBe(
      '<img src=x onerror="window.__xss=1"> ↵ <script>window.__xss=2</script>',
    );
    expect(harness.host.getDecorativePreviewSnapshot()).toMatchObject({
      visible: true,
      kind: "after",
      text: label,
    });
    const notices = latestNotice(harness, 0);
    expect(notices[0]?.renderOptions?.after?.contentText).toBe(label);
    // Exactly the same two decoration channels are used: no HTML parsing,
    // no editor.edit call and no other document mutation API exists on the
    // fake editor. The hover-free prefix decoration also never touches text.
    expect(latestNotice(harness, 1)).toEqual([]);
    expect(harness.editor).not.toHaveProperty("edit");
    expect(harness.runtime.text).toBe(payload);
  });

  it("keeps the pure preview helper independent from the host", () => {
    expect(typeof DecorativePreview).toBe("function");
  });
});
