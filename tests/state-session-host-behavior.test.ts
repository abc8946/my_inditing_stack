import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { StateRuntime } from "../src/kernel";
import { StateSessionHost } from "../src/extension/stateSessionHost";
import { StateKernelClient } from "../src/ui/formal/bridge/stateKernelClient";
import type { TargetEditorTracker } from "../src/extension/targetEditorTracker";

vi.mock("vscode", () => ({
  window: {
    showErrorMessage: vi.fn(),
    showWarningMessage: vi.fn(),
  },
  env: {
    clipboard: { writeText: vi.fn(async () => undefined) },
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness() {
  const runtime = new StateRuntime({
    text: "你好",
    containers: [
      {
        kind: "token",
        elements: [{ kind: "token", start: 0, end: 2 }],
      },
    ],
    cursor: 2,
  });
  const write = deferred<boolean>();
  const commit = vi.fn(() => write.promise);
  const target = {
    resolve: vi.fn(() => ({ editor: {}, selection: {} })),
    commit,
  };
  let receive: ((message: unknown) => void) | null = null;
  const posted: unknown[] = [];
  const view = {
    webview: {
      onDidReceiveMessage: (listener: (message: unknown) => void) => {
        receive = listener;
        return { dispose() {} };
      },
      postMessage: vi.fn(async (message: unknown) => {
        posted.push(message);
        return true;
      }),
    },
    onDidDispose: () => ({ dispose() {} }),
  } as unknown as vscode.WebviewView;
  const host = new StateSessionHost(
    runtime,
    target as unknown as TargetEditorTracker,
  );
  host.attachView(view);
  const deliver = (message: unknown): void => {
    if (!receive) throw new Error("Webview not attached");
    receive(message);
  };
  deliver({ type: "ready" });
  return { runtime, host, commit, write, posted, deliver };
}

function errorsIn(posted: unknown[]): string[] {
  return posted
    .filter(
      (message): message is { type: "error"; message: string } =>
        typeof message === "object" &&
        message !== null &&
        (message as { type?: unknown }).type === "error",
    )
    .map((message) => message.message);
}

describe("host behaviour in transient COMMITTING state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a repeated Enter but queues ordinary input until the write settles", async () => {
    const harness = createHarness();
    const { runtime, deliver, commit, write } = harness;

    deliver({ type: "command", command: { type: "press-enter" } });
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    expect(commit).toHaveBeenCalledWith("你好\n");
    expect(runtime.commitPending).toBe(true);
    expect(runtime.text).toBe("你好");

    // Enter is idempotent while a transaction is in flight.
    deliver({ type: "command", command: { type: "press-enter" } });
    deliver({ type: "command", command: { type: "press-enter" } });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(errorsIn(harness.posted)).toEqual([
      "正在提交，已忽略重复提交。",
      "正在提交，已忽略重复提交。",
    ]);

    // Other actions are serialized behind the pending write. They must not be
    // applied to the old frame, and must not be dropped when the write ends.
    deliver({
      type: "command",
      command: { type: "insert-text", text: "新" },
    });
    deliver({
      type: "command",
      command: { type: "insert-text", text: "稿" },
    });
    expect(runtime.text).toBe("你好");
    expect(runtime.commitPending).toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);

    write.resolve(true);
    await vi.waitFor(() => expect(runtime.text).toBe("新稿"));
    expect(runtime.commitPending).toBe(false);
    expect(runtime.cursor).toBe(2);
    expect(runtime.lastCommit?.insertedText).toBe("你好\n");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(errorsIn(harness.posted)).toEqual([
      "正在提交，已忽略重复提交。",
      "正在提交，已忽略重复提交。",
    ]);
  });

  it("preserves the frame on write failure and then applies queued input in order", async () => {
    const harness = createHarness();
    const { runtime, deliver, commit, write } = harness;

    deliver({ type: "command", command: { type: "press-enter" } });
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    deliver({
      type: "command",
      command: { type: "insert-text", text: "再试" },
    });
    expect(runtime.text).toBe("你好");

    write.resolve(false);
    await vi.waitFor(() => expect(runtime.text).toBe("你好再试"));
    await vi.waitFor(() => expect(runtime.commitPending).toBe(false));
    expect(runtime.lastCommit?.insertedText).toBe("你好\n");
    expect(errorsIn(harness.posted)).toContain(
      "提交失败：目标编辑器不可用或编辑被拒绝；输入帧已保留。",
    );
    expect(vscode.window.showErrorMessage).toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("serializes undo behind a successful commit instead of undoing the in-flight frame", async () => {
    const harness = createHarness();
    const { runtime, deliver, commit, write } = harness;
    expect(runtime.canUndo).toBe(false);
    runtime.dispatch({ kind: "text-input", text: "！" }); // non-empty undo history
    expect(runtime.canUndo).toBe(true);

    deliver({ type: "command", command: { type: "press-enter" } });
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    deliver({ type: "command", command: { type: "undo" } });
    // The old frame remains intact and undo has not run yet.
    expect(runtime.text).toBe("你好！");
    expect(runtime.commitPending).toBe(true);

    write.resolve(true);
    await vi.waitFor(() => expect(runtime.commitPending).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // finishCommit cleared history; the queued undo is now a harmless no-op
    // on the fresh empty frame rather than corrupting the written text.
    expect(runtime.text).toBe("");
    expect(runtime.canUndo).toBe(false);
    expect(runtime.lastCommit?.insertedText).toBe("你好！\n");
    expect(errorsIn(harness.posted)).toEqual([]);
  });
});

describe("high-miss standby Space regression", () => {
  it("treats Space as a silent no-op when high-miss is armed without a fence", () => {
    const runtime = new StateRuntime({
      config: {},
      settings: { errorMode: "high" },
    });
    const errors: unknown[] = [];
    const commits: unknown[] = [];
    const client = new StateKernelClient(runtime, {
      onError: (error) => errors.push(error),
      onCommit: (commit) => commits.push(commit),
    });

    // H0: armed and empty.
    client.send({ type: "press-space" });
    expect(errors).toEqual([]);
    expect(runtime.text).toBe("");
    expect(runtime.activeFence).toBeNull();
    expect(commits).toEqual([]);

    // H1: armed clean draft (reachable by toggling high after normal typing).
    client.send({ type: "set-error-mode", mode: "normal" });
    client.send({ type: "insert-text", text: "甲" });
    client.send({ type: "set-error-mode", mode: "high" });
    expect(runtime.activeFence).toBeNull();
    client.send({ type: "press-space" });
    expect(errors).toEqual([]);
    expect(runtime.text).toBe("甲");
    expect(runtime.activeFence).toBeNull();
    expect(commits).toEqual([]);
  });
});
