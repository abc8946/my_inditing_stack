import { chromium } from "playwright-core";

/**
 * Sequence-level user workflows for the V12 editor. The exhaustive one-step
 * state × action matrix lives in v12-behavior-matrix-e2e.mjs; this file checks
 * that realistic multi-step journeys compose those transitions correctly
 * through real keyboard, mouse and clipboard/IME events.
 */

const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const edgePath = process.env.EDGE_PATH;
const browser = await chromium.launch(
  edgePath ? { executablePath: edgePath, headless: true } : { channel: "msedge", headless: true },
);
const completed = [];
let current = "";
const runtimeErrors = [];

function assert(condition, message) {
  if (!condition) throw new Error(`${current}: ${message}`);
}

const snapshot = (page) =>
  page.evaluate(() => {
    const dev = window.__stateFormalDev;
    const runtime = dev?.runtime;
    const fence = runtime?.activeFence?.lifecycle ?? null;
    const macro = runtime?.commitPending
      ? "C"
      : runtime?.settings.errorMode === "normal"
        ? runtime.text.length === 0
          ? "N0"
          : "N1"
        : fence === "open"
          ? "H2"
          : fence === "window"
            ? "H3"
            : runtime.text.length === 0
              ? "H0"
              : "H1";
    return {
      macro,
      text: runtime?.text,
      cursor: runtime?.cursor,
      anchor: runtime?.selectionAnchor,
      errorMode: runtime?.settings.errorMode,
      fence,
      pending: runtime?.commitPending,
      canUndo: runtime?.canUndo,
      canRedo: runtime?.canRedo,
      dom: document.querySelector(".editor-content")?.textContent,
      composing: Boolean(document.querySelector(".v12-editor-host.is-composing")),
      lastCommit: dev?.lastCommit ?? null,
      lastError: dev?.lastError ?? null,
    };
  });

const wait = (page, ms = 220) => page.waitForTimeout(ms);

async function open(viewport = { width: 1440, height: 420 }) {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", (error) => runtimeErrors.push(`${current}: ${error.message}`));
  await page.goto(`${base}/formal.html?ui=v12`, { waitUntil: "networkidle" });
  await page.locator(".editor-content").click();
  return page;
}

async function type(page, text) {
  await page.keyboard.type(text, { delay: 18 });
  await wait(page, 260);
}

async function finishPending(page) {
  const mid = await snapshot(page);
  assert(mid.pending === true, `expected COMMITTING before finish: ${JSON.stringify(mid)}`);
  await page.evaluate(() => window.__stateFormalDev.client.finishCommit());
  await wait(page, 180);
  return mid;
}

async function paste(page, text) {
  await page.evaluate((clipboardText) => {
    const content = document.querySelector(".editor-content");
    const data = new DataTransfer();
    data.setData("text/plain", clipboardText);
    content.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
  await wait(page, 360);
}

async function run(name, fn) {
  current = name;
  const page = await open();
  try {
    await fn(page);
    const state = await snapshot(page);
    assert(state.lastError === null, `workflow ended with kernel error ${state.lastError}`);
    completed.push(name);
  } finally {
    await page.close();
  }
}

try {
  await run("new-draft: type → pick candidate → undo → redo → commit", async (page) => {
    let s = await snapshot(page);
    assert(s.macro === "N0", "new page should start in ordinary empty state");
    await type(page, "甲乙他");
    s = await snapshot(page);
    assert(s.macro === "N1" && s.text === "甲乙他", "typing should create an ordinary draft");
    assert((await page.locator(".cand .word").allInnerTexts()).map((t) => t.trim()).includes("她"), "alias candidates should be offered");
    await page.locator(".cand", { hasText: "她" }).first().click();
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "甲乙她" && s.macro === "N1", `candidate click should replace alias: ${JSON.stringify(s)}`);
    await page.keyboard.press("Control+z");
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "甲乙他" && s.macro === "N1", "undo should restore the written alias");
    await page.keyboard.press("Control+y");
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "甲乙她" && s.macro === "N1", "redo should reapply the chosen candidate");
    await type(page, "。");
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.macro === "C" && mid.lastCommit?.insertedText === "甲乙她。\n", "commit payload should be final visible text plus newline");
    s = await snapshot(page);
    assert(s.macro === "N0" && s.text === "" && s.dom === "", "successful commit should clear the frame and DOM");
  });

  await run("revise a sentence: move, insert, delete, select, undo, commit", async (page) => {
    await page.keyboard.insertText("春夏秋冬");
    await wait(page);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await wait(page);
    let s = await snapshot(page);
    assert(s.macro === "N1" && s.cursor === 2, "left arrows should move inside the ordinary draft");
    await type(page, "新");
    s = await snapshot(page);
    assert(s.text === "春夏新秋冬" && s.cursor === 3, "typing in the middle should insert at caret");
    await page.keyboard.press("Backspace");
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "春夏秋冬" && s.cursor === 2, "Backspace should remove the inserted character");
    await page.keyboard.press("Delete");
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "春夏冬" && s.cursor === 2, "Delete should remove the character on the right");
    await page.keyboard.press("Shift+ArrowLeft");
    await wait(page);
    s = await snapshot(page);
    assert(s.anchor === 2 && s.cursor === 1, "Shift+ArrowLeft should select the character to the left");
    await page.keyboard.press("Backspace");
    await wait(page);
    s = await snapshot(page);
    assert(s.text === "春冬" && s.anchor === null, "Backspace should delete only the selected range");
    await page.keyboard.press("Control+z");
    await wait(page);
    s = await snapshot(page);
    assert(
      s.text === "春夏冬" && s.anchor === 2 && s.cursor === 1,
      "undo should restore both the deleted text and its selection",
    );
    // Enter with a selection first collapses and returns to the clean tail;
    // it must not commit until a second Enter at the clean tail.
    await page.keyboard.press("Enter");
    await wait(page, 80);
    s = await snapshot(page);
    assert(
      s.macro === "N1" && s.pending === false && s.anchor === null && s.cursor === 3,
      `first Enter after undo should only return to tail: ${JSON.stringify(s)}`,
    );
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === "春夏冬\n", "revised draft should commit once with final text");
    assert((await snapshot(page)).macro === "N0", "commit leaves ordinary empty state");
  });

  await run("uncertain wording: high-miss fence → window → settle → normal → commit", async (page) => {
    await type(page, "初稿");
    await page.keyboard.press("F3");
    await wait(page);
    let s = await snapshot(page);
    assert(s.macro === "H1" && s.text === "初稿", "F3 on an ordinary draft should enter high-miss standby");
    await type(page, "待核");
    s = await snapshot(page);
    assert(
      s.macro === "H2" && s.fence === "open" && s.text === "初稿待核",
      `typing in high-miss should open a fence: ${JSON.stringify(s)}`,
    );
    await page.keyboard.press("Space");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "H3" && s.fence === "window", "Space should close the fence into a processing window");
    await type(page, "改");
    s = await snapshot(page);
    assert(s.macro === "H3" && s.text === "初稿待核改", "typing in a window should stay in that window");
    await page.keyboard.press("Space");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "H1" && s.fence === null && s.text === "初稿待核改", "Space should settle the window into high-miss standby");
    await page.keyboard.press("F3");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "N1" && s.text === "初稿待核改", "F3 back to normal should preserve the text");
    await type(page, "定稿。");
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === "初稿待核改定稿。\n", "settled high-miss text and later normal text should be committed together");
    assert((await snapshot(page)).macro === "N0", "high-settled frame should finish in ordinary empty state");
  });

  await run("abandon an uncertain passage: F3 fence → F3 back → undo/redo → Enter", async (page) => {
    await type(page, "甲");
    await page.keyboard.press("F3");
    await wait(page);
    await type(page, "乙");
    let s = await snapshot(page);
    assert(s.macro === "H2" && s.fence === "open", "new high-miss input should open fence");
    await page.keyboard.press("F3");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "N1" && s.fence === null && s.text === "甲乙", "leaving high-miss should settle fence and keep text");
    await page.keyboard.press("Control+z");
    await wait(page);
    s = await snapshot(page);
    assert(
      s.macro === "H1" && s.text === "甲" && s.errorMode === "high",
      `undo after returning from high-miss restores the prior high-miss standby snapshot: ${JSON.stringify(s)}`,
    );
    await page.keyboard.press("Control+y");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "N1" && s.text === "甲乙", `redo should restore the normal settled draft: ${JSON.stringify(s)}`);
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === "甲乙\n", "cancelled uncertainty should still commit as ordinary draft");
  });

  await run("empty frame Enter writes newline, then next paragraph commits normally", async (page) => {
    await page.keyboard.press("Enter");
    await wait(page, 80);
    let mid = await finishPending(page);
    assert(mid.lastCommit?.text === "" && mid.lastCommit?.insertedText === "\n", "empty frame should request exactly one newline");
    let s = await snapshot(page);
    assert(s.macro === "N0", "newline commit should return to ordinary empty state");
    await type(page, "第二段");
    await page.keyboard.press("Enter");
    await wait(page, 80);
    mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === "第二段\n", "next paragraph should commit its own text plus newline");
    assert((await snapshot(page)).macro === "N0", "second commit should end empty");
  });

  await run("native IME composition stays out of authority until committed", async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "ni",
      selectionStart: 2,
      selectionEnd: 2,
      replacementStart: 0,
      replacementEnd: 0,
    });
    await wait(page, 100);
    let s = await snapshot(page);
    assert(s.macro === "N0" && s.text === "", "preedit must not enter kernel text");
    assert(s.dom === "ni" && s.composing, "native DOM should show composing text");
    await cdp.send("Input.imeSetComposition", {
      text: "你h",
      selectionStart: 2,
      selectionEnd: 2,
      replacementStart: 0,
      replacementEnd: 0,
    });
    await wait(page, 100);
    s = await snapshot(page);
    assert(s.macro === "N0" && s.text === "", "updated preedit still must not enter kernel");
    await cdp.send("Input.insertText", { text: "你好" });
    await wait(page, 260);
    s = await snapshot(page);
    assert(s.macro === "N1" && s.text === "你好" && s.composing === false, "committed IME text should enter kernel once");
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === "你好\n", "IME-composed draft should commit once as normal text");
  });

  await run("paste an article, undo/redo, then commit as a clean frame", async (page) => {
    await paste(page, "第一句。\n第二句。");
    let s = await snapshot(page);
    assert(s.macro === "N1", "paste should produce an ordinary draft");
    const normalized = s.text;
    assert(normalized === "第一句。 第二句。", `multiline paste should flatten line breaks in this UI: ${JSON.stringify(normalized)}`);
    await page.keyboard.press("Control+z");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "N0" && s.text === "", "undo after a single paste should clear the pasted chunk");
    await page.keyboard.press("Control+y");
    await wait(page);
    s = await snapshot(page);
    assert(s.macro === "N1" && s.text === normalized, "redo should restore the exact pasted article");
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const mid = await finishPending(page);
    assert(mid.lastCommit?.insertedText === `${normalized}\n`, "commit should preserve pasted content exactly plus newline");
  });

  assert(runtimeErrors.length === 0, `uncaught page errors: ${runtimeErrors.join(" | ")}`);
  console.log(`V12 workflow E2E passed (${completed.length} journeys)`);
  for (const name of completed) console.log(`  ✓ ${name}`);
} finally {
  await browser.close();
}
