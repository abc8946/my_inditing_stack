const assert = require("node:assert/strict");
const vscode = require("vscode");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, label, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await predicate()) {
      return;
    }
    await delay(40);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function run() {
  const expectedKernel = process.env.INPUT_STACK_SMOKE_KERNEL ?? "next";
  const manifest = require("../package.json");
  const extension = vscode.extensions.getExtension(`${manifest.publisher}.${manifest.name}`);
  assert.ok(extension, "development extension is discoverable");

  const api = await extension.activate();
  assert.equal(
    api.kernel,
    expectedKernel,
    "kernel selection follows textCreationInputStack.kernel",
  );
  assert.ok(api.host, "host bridge is exported");
  if (expectedKernel === "next") {
    assert.ok(api.runtime, "StateRuntime is exported");
    assert.equal(api.session, undefined, "legacy session is not created for next kernel");
    assert.equal(api.runtime.settings.editMode, "character");
    assert.equal(api.runtime.settings.errorMode, "normal");
    assert.equal(api.runtime.settings.backspaceSuite, "character");
  } else {
    assert.ok(api.session, "InputStackSession is exported");
    assert.equal(api.runtime, undefined, "StateRuntime is not created for legacy kernel");
  }

  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes("textCreationInputStack.open"), "open command is registered");
  assert.ok(
    commands.includes("textCreationInputStack.openEnglish"),
    "openEnglish command is registered",
  );
  assert.ok(
    commands.includes("textCreationInputStack.openSettings"),
    "openSettings command is registered",
  );

  // A real target editor in the VS Code host.
  const document = await vscode.workspace.openTextDocument({
    content: "",
    language: "plaintext",
  });
  const editor = await vscode.window.showTextDocument(document);
  editor.selection = new vscode.Selection(
    new vscode.Position(0, 0),
    new vscode.Position(0, 0),
  );
  await delay(120);
  assert.ok(api.targetTracker.resolve(), "VS Code host resolves the real target editor");

  if (expectedKernel === "next") {
    // Decoration preview: real read-only VS Code decorations on a non-empty
    // line. It must appear while the stack is focused and never edit the doc.
    const previewDoc = await vscode.workspace.openTextDocument({
      content: "已经写好的正文",
      language: "plaintext",
    });
    const previewEditor = await vscode.window.showTextDocument(previewDoc);
    previewEditor.selection = new vscode.Selection(
      new vscode.Position(0, 4),
      new vscode.Position(0, 4),
    );
    await delay(120);
    const previewVersion = previewDoc.version;
    const previewDirtyBefore = previewDoc.isDirty;
    // Extension-host tests run without a resolved bottom-panel WebviewView.
    // Attach a tiny view-shaped harness so visibility/focus messages exercise
    // the same host path as the real Webview.
    api.host.attachView({
      visible: true,
      webview: {
        onDidReceiveMessage: () => ({ dispose() {} }),
        postMessage: async () => true,
      },
      onDidDispose: () => ({ dispose() {} }),
      onDidChangeVisibility: () => ({ dispose() {} }),
    });
    api.host.receiveMessage({ type: "ready", focused: true });
    api.host.receiveMessage({
      type: "command",
      command: { type: "adopt-text", text: "装饰预览", start: 4, end: 4 },
    });
    await waitFor(
      () =>
        api.host.getDecorativePreviewSnapshot().visible &&
        api.host.getDecorativePreviewSnapshot().text === "装饰预览",
      "decorative preview becomes visible for real frame text",
    );
    assert.equal(
      api.host.getDecorativePreviewSnapshot().kind,
      "after",
      "non-empty line anchors the preview after the caret",
    );
    assert.equal(previewDoc.getText(), "已经写好的正文", "preview never edits the document");
    assert.equal(previewDoc.version, previewVersion, "preview never bumps document version");
    assert.equal(previewDoc.isDirty, previewDirtyBefore, "preview never changes dirty state");
    api.host.receiveMessage({ type: "preview-focus", focused: false });
    assert.equal(
      api.host.getDecorativePreviewSnapshot().visible,
      false,
      "preview hides when the input stack loses focus",
    );
    api.host.receiveMessage({
      type: "command",
      command: { type: "clear-frame" },
    });
    await waitFor(() => api.runtime.text === "", "preview probe frame clears");
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    await delay(120);
    const restored = await vscode.window.showTextDocument(document);
    restored.selection = new vscode.Selection(
      new vscode.Position(0, 0),
      new vscode.Position(0, 0),
    );
    await delay(120);
  }

  const normalizeEol = () => document.getText().replace(/\r\n?/g, "\n");
  const documentVersionBeforePreview = document.version;
  const documentDirtyBeforePreview = document.isDirty;
  api.host.receiveMessage({ type: "ready", focused: true });
  api.host.receiveMessage({
    type: "command",
    command: { type: "adopt-text", text: "你好", start: 2, end: 2 },
  });

  if (expectedKernel === "next") {
    const runtime = api.runtime;
    await waitFor(() => runtime.text === "你好", "native adopt reaches StateRuntime");
    await waitFor(
      () => api.host.getDecorativePreviewSnapshot().visible,
      "empty-line inlay preview becomes visible",
    );
    assert.equal(api.host.getDecorativePreviewSnapshot().kind, "inlay");
    assert.equal(api.host.getDecorativePreviewSnapshot().text, "你好");
    assert.equal(document.getText(), "", "empty-line preview does not write text");
    assert.equal(document.version, documentVersionBeforePreview, "empty-line preview never bumps document version");
    assert.equal(document.isDirty, documentDirtyBeforePreview, "empty-line preview never changes dirty state");

    // A clean normal tail commits in one Enter through the host transaction.
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(
      () => normalizeEol() === "你好\n",
      "target editor receives the committed frame from one Enter",
    );
    await waitFor(() => runtime.text === "", "frame clears after commit");
    assert.equal(
      api.host.getDecorativePreviewSnapshot().visible,
      false,
      "preview is gone after a real commit",
    );
    assert.equal(runtime.commitPending, false);
    assert.equal(runtime.lastCommit?.insertedText, "你好\n");
    const afterFirst = api.targetTracker.resolve();
    assert.equal(
      afterFirst?.selection.start.line,
      1,
      "cursor follows the inserted newline to line 1 (even when the document uses CRLF)",
    );
    assert.equal(afterFirst?.selection.start.character, 0);

    // Plain/Shift Up/Down pass-through to the target editor (V12 host
    // forwarding). The input frame is untouched; only the target selection
    // moves via native cursor commands.
    api.host.receiveMessage({
      type: "move-target-cursor",
      direction: -1,
      select: false,
    });
    await waitFor(
      () => api.targetTracker.resolve()?.selection.active.line === 0,
      "Up pass-through moves target cursor to previous line",
    );
    api.host.receiveMessage({
      type: "move-target-cursor",
      direction: 1,
      select: true,
    });
    await waitFor(
      () => {
        const selection = api.targetTracker.resolve()?.selection;
        return Boolean(selection && selection.start.line === 0 && selection.end.line === 1);
      },
      "Shift+Down pass-through extends target selection",
    );
    // Restore the remembered target selection for the next commit case.
    const targetEditor = api.targetTracker.resolve()?.editor;
    assert.ok(targetEditor, "target editor resolves after cursor pass-through");
    targetEditor.selection = new vscode.Selection(
      new vscode.Position(1, 0),
      new vscode.Position(1, 0),
    );
    await delay(120);

    // Second out-of-stack: the target cursor must follow the inserted newline
    // so the next commit appends on the next line instead of piling blank lines.
    api.host.receiveMessage({ type: "ready", focused: true });
    api.host.receiveMessage({
      type: "command",
      command: { type: "adopt-text", text: "世界", start: 2, end: 2 },
    });
    await waitFor(() => runtime.text === "世界", "second native adopt reaches StateRuntime");
    await waitFor(
      () => api.host.getDecorativePreviewSnapshot().visible,
      "second preview becomes visible",
    );
    assert.equal(api.host.getDecorativePreviewSnapshot().kind, "inlay");
    assert.equal(normalizeEol(), "你好\n", "second preview does not write into the document");
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(
      () => normalizeEol() === "你好\n世界\n",
      "second one-Enter commit appends on the next line",
    );
    await waitFor(() => runtime.text === "", "second frame clears after commit");
    const afterSecond = api.targetTracker.resolve();
    assert.equal(
      afterSecond?.selection.start.line,
      2,
      "cursor follows the second inserted newline to line 2",
    );
    assert.equal(afterSecond?.selection.start.character, 0);

    // Empty frame Enter commits a pure newline through the host transaction.
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(
      () => normalizeEol() === "你好\n世界\n\n",
      "empty frame Enter writes a newline to the target editor",
    );
    await waitFor(() => runtime.commitPending === false, "empty newline transaction finishes");
    assert.equal(runtime.lastCommit?.text, "");
    assert.equal(runtime.lastCommit?.insertedText, "\n");
    const afterEmpty = api.targetTracker.resolve();
    assert.equal(afterEmpty?.selection.start.line, 3, "cursor follows the empty newline to line 3");
    assert.equal(afterEmpty?.selection.start.character, 0);

    // The debug copy action must use the real VS Code clipboard, not the
    // Webview iframe clipboard that fails inside VS Code.
    api.host.receiveMessage({ type: "copy-state-card" });
    let copiedCard = null;
    await waitFor(async () => {
      const clipboardText = await vscode.env.clipboard.readText();
      if (!clipboardText.trimStart().startsWith("{")) {
        return false;
      }
      try {
        const parsed = JSON.parse(clipboardText);
        if (parsed.kernel !== "next" || parsed.mode !== "T") {
          return false;
        }
        copiedCard = parsed;
        return true;
      } catch {
        return false;
      }
    }, "host clipboard receives the debug state card");
    assert.equal(copiedCard.text, "");
    assert.equal(copiedCard.canCommitOnEnter, true);
    assert.ok(Array.isArray(copiedCard.display?.tokens), "copied card includes display projection");
    assert.ok(Array.isArray(copiedCard.containers), "copied card includes containers");

    // Real-host R directive: expanded target text, private metadata, and
    // live reconciliation on an unsaved editor edit.
    assert.ok(api.tracking, "tracking service is exported for host smoke");
    const trackingDoc = await vscode.workspace.openTextDocument({ content: "", language: "plaintext" });
    await vscode.window.showTextDocument(trackingDoc);
    await delay(180);
    api.host.receiveMessage({ type: "command", command: { type: "adopt-text", text: "甲￥R@100@", start: 8, end: 8 } });
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(() => trackingDoc.getText().includes("甲100"), "real target receives expanded R value without raw directive");
    await waitFor(() => api.tracking.store.forDocument(trackingDoc.uri.toString()).length === 1, "real commit registers one persistent tracking anchor");
    const registered = api.tracking.store.forDocument(trackingDoc.uri.toString())[0];
    assert.equal(registered.kind, "track");
    assert.equal(registered.indexValue, "100");
    assert.equal(registered.state, 1);
    const savedVersion = trackingDoc.version;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(trackingDoc.uri, new vscode.Position(trackingDoc.lineCount, 0), "后记新增");
    await vscode.workspace.applyEdit(edit);
    await waitFor(() => trackingDoc.version > savedVersion, "real buffer changes without saving");
    await waitFor(() => api.tracking.store.forDocument(trackingDoc.uri.toString())[0].baselineText.includes("后记新增"), "unsaved edit triggers live shadow/baseline maintenance");
    assert.equal(trackingDoc.isDirty, true, "tracking maintenance runs on dirty in-memory buffer, not only saved/committed files");

    // Experimental Rime query + M explicit registration in the real host.
    const qsDoc = await vscode.workspace.openTextDocument({ content: "", language: "plaintext" });
    await vscode.window.showTextDocument(qsDoc);
    await delay(180);
    api.host.receiveMessage({ type: "command", command: { type: "adopt-text", text: "￥M@妊娠@", start: 7, end: 7 } });
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(() => qsDoc.getText().includes("妊娠") && !qsDoc.getText().includes("￥M"), "real host expands M shell to target");
    await waitFor(() => api.tracking.quickSuggestions.snapshot().entries.some((entry) => entry.target === "妊娠"), "M commit registers experimental quick suggestion");
    const quickEntry = api.tracking.quickSuggestions.snapshot().entries.find((entry) => entry.target === "妊娠");
    assert.equal(quickEntry.enabled, true);
    assert.equal(quickEntry.origin, "manual");
    assert.ok(quickEntry.row === 0 || quickEntry.row === 1, "captured bubble defaults to first or second row");
    const capturedFirst = api.tracking.queryQuickSuggestions("renshen");
    assert.equal(capturedFirst[0].kind, "captured");
    assert.equal(capturedFirst[0].target, "妊娠");
    assert.equal(api.tracking.rimeLexicon.status().entries, 65125);
    const lexiconOnly = api.tracking.queryQuickSuggestions("cuican");
    assert.ok(lexiconOnly.some((candidate) => candidate.kind === "lexicon" && candidate.target === "璀璨"));
  } else {
    const session = api.session;
    await waitFor(
      () => session.getState().text === "你好",
      "native adopt reaches InputStackSession",
    );

    // The legacy kernel commits directly on frame-end Enter.
    api.host.receiveMessage({ type: "command", command: { type: "press-enter" } });
    await waitFor(
      () => normalizeEol() === "你好\n",
      "legacy target editor receives the committed frame",
    );
    await waitFor(() => session.getState().text === "", "legacy frame clears after commit");
  }

  console.log(`VS Code extension-host smoke passed (${expectedKernel})`);
}

module.exports = { run };
