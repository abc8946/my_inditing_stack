import { chromium } from "playwright-core";

/**
 * Behavioural model test for the production V12 state machine.
 *
 * The model deliberately ignores which concrete characters are present. It
 * keeps only seven user-observable states (six synchronous states here; the
 * transient COMMITTING state is covered by the host behaviour unit tests).
 * Every synchronous state is exercised against the same twelve action classes.
 * See TEST_BEHAVIOR_MODEL.md for the graph, fixtures and transition table.
 */

const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const edgePath = process.env.EDGE_PATH;
const browser = await chromium.launch(
  edgePath ? { executablePath: edgePath, headless: true } : { channel: "msedge", headless: true },
);
const page = await browser.newPage({ viewport: { width: 1400, height: 460 }, deviceScaleFactor: 1 });

const ACTIONS = [
  "type",
  "space",
  "enter",
  "backspace",
  "deleteForward",
  "moveLeft",
  "selectLeft",
  "undo",
  "redo",
  "replace",
  "toggleMode",
  "clear",
];
const STATES = ["N0", "N1", "H0", "H1", "H2", "H3"];
const FIXTURE_TEXT = "甲乙他";

// Expected observable snapshot: next macro state, text, caret offset and
// selection anchor. Character identities are only fixture payloads here.
const TABLE = {
  N0: {
    type: ["N1", "新", 1, null],
    space: ["N1", " ", 1, null],
    enter: ["N0", "", 0, null, "\n"],
    backspace: ["N0", "", 0, null],
    deleteForward: ["N0", "", 0, null],
    moveLeft: ["N0", "", 0, null],
    selectLeft: ["N0", "", 0, 0],
    undo: ["N0", "", 0, null],
    redo: ["N0", "", 0, null],
    replace: ["N0", "", 0, null],
    toggleMode: ["H0", "", 0, null],
    clear: ["N0", "", 0, null],
  },
  N1: {
    type: ["N1", "甲乙他新", 4, null],
    space: ["N1", "甲乙他 ", 4, null],
    enter: ["N0", "", 0, null, "甲乙他\n"],
    backspace: ["N1", "甲乙", 2, null],
    deleteForward: ["N1", "甲乙他", 3, null],
    moveLeft: ["N1", "甲乙他", 2, null],
    selectLeft: ["N1", "甲乙他", 2, 3],
    undo: ["N1", "甲乙", 2, null],
    redo: ["N1", "甲乙他", 3, null],
    replace: ["N1", "甲乙她", 3, null],
    toggleMode: ["H1", "甲乙他", 3, null],
    clear: ["N0", "", 0, null],
  },
  H0: {
    type: ["H2", "新", 1, null],
    space: ["H0", "", 0, null],
    enter: ["H0", "", 0, null, "\n"],
    backspace: ["H0", "", 0, null],
    deleteForward: ["H0", "", 0, null],
    moveLeft: ["H0", "", 0, null],
    selectLeft: ["H0", "", 0, 0],
    undo: ["H0", "", 0, null],
    redo: ["H0", "", 0, null],
    replace: ["H0", "", 0, null],
    toggleMode: ["N0", "", 0, null],
    clear: ["H0", "", 0, null],
  },
  H1: {
    type: ["H2", "甲乙他新", 4, null],
    space: ["H1", "甲乙他", 3, null],
    enter: ["H0", "", 0, null, "甲乙他\n"],
    backspace: ["H1", "甲乙", 2, null],
    deleteForward: ["H1", "甲乙他", 3, null],
    moveLeft: ["H1", "甲乙他", 2, null],
    selectLeft: ["H1", "甲乙他", 2, 3],
    undo: ["N1", "甲乙", 2, null],
    redo: ["H1", "甲乙他", 3, null],
    replace: ["H1", "甲乙她", 3, null],
    toggleMode: ["N1", "甲乙他", 3, null],
    clear: ["H0", "", 0, null],
  },
  H2: {
    type: ["H2", "甲乙他新", 4, null],
    space: ["H3", "甲乙他", 3, null],
    enter: ["H1", "甲乙他", 3, null],
    backspace: ["H2", "甲乙", 2, null],
    deleteForward: ["H2", "甲乙他", 3, null],
    moveLeft: ["H2", "甲乙他", 2, null],
    selectLeft: ["H2", "甲乙他", 2, 3],
    undo: ["H2", "甲乙", 2, null],
    redo: ["H2", "甲乙他", 3, null],
    replace: ["H2", "甲乙她", 3, null],
    toggleMode: ["N1", "甲乙他", 3, null],
    clear: ["H0", "", 0, null],
  },
  H3: {
    type: ["H3", "甲乙他新", 4, null],
    space: ["H1", "甲乙他", 3, null],
    enter: ["H1", "甲乙他", 3, null],
    backspace: ["H3", "甲乙", 2, null],
    deleteForward: ["H3", "甲乙他", 3, null],
    moveLeft: ["H3", "甲乙他", 2, null],
    selectLeft: ["H3", "甲乙他", 2, 3],
    undo: ["H2", "甲乙", 2, null],
    redo: ["H3", "甲乙他", 3, null],
    replace: ["H3", "甲乙她", 3, null],
    toggleMode: ["N1", "甲乙他", 3, null],
    clear: ["H0", "", 0, null],
  },
};

const MODEL_NAMES = {
  N0: "普通·空栈",
  N1: "普通·草稿",
  H0: "高谬待命·空栈",
  H1: "高谬待命·草稿",
  H2: "高谬·开放围栏",
  H3: "高谬·处理窗口",
  C: "提交中",
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const snapshot = () =>
  page.evaluate(() => {
    const dev = window.__stateFormalDev;
    const runtime = dev?.runtime;
    if (!dev || !runtime) return null;
    const fence = runtime.activeFence?.lifecycle ?? null;
    const macro = runtime.commitPending
      ? "C"
      : runtime.settings.errorMode === "normal"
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
      text: runtime.text,
      cursor: runtime.cursor,
      anchor: runtime.selectionAnchor,
      errorMode: runtime.settings.errorMode,
      fence,
      pending: runtime.commitPending,
      canUndo: runtime.canUndo,
      canRedo: runtime.canRedo,
      domText: document.querySelector(".editor-content")?.textContent ?? null,
      lastCommit: dev.lastCommit?.insertedText ?? null,
      lastError: dev.lastError ?? null,
    };
  });

async function send(command) {
  const error = await page.evaluate((value) => {
    const dev = window.__stateFormalDev;
    dev.lastError = null;
    dev.client.send(value);
    return dev.lastError ?? null;
  }, command);
  assert(error === null, `Kernel command ${command.type} raised: ${error}`);
}

async function resetTo(state) {
  await page.goto(`${base}/formal.html?ui=v12`, { waitUntil: "load" });
  await page.waitForFunction(
    () => Boolean(window.__stateFormalDev?.runtime && document.querySelector(".editor-content")),
  );
  await page.locator(".editor-content").click();
  const typeEach = async (text) => {
    for (const character of text) {
      await send({ type: "insert-text", text: character });
    }
  };
  if (state === "N0") return;
  if (state === "H0") {
    await send({ type: "set-error-mode", mode: "high" });
    return;
  }
  if (state === "H1") {
    await typeEach(FIXTURE_TEXT);
    await send({ type: "set-error-mode", mode: "high" });
    return;
  }
  if (state === "H2" || state === "H3") {
    await send({ type: "set-error-mode", mode: "high" });
    await typeEach(FIXTURE_TEXT);
    if (state === "H3") await send({ type: "press-space" });
    return;
  }
  if (state === "N1") {
    await typeEach(FIXTURE_TEXT);
    return;
  }
  throw new Error(`Unknown state fixture: ${state}`);
}

async function perform(action) {
  switch (action) {
    case "type":
      await send({ type: "insert-text", text: "新" });
      return;
    case "space":
      await send({ type: "press-space" });
      return;
    case "backspace":
      await send({ type: "delete-backward" });
      return;
    case "deleteForward":
      await send({ type: "delete-forward" });
      return;
    case "moveLeft":
      await send({ type: "move", direction: -1, extend: false });
      return;
    case "selectLeft":
      await send({ type: "move", direction: -1, extend: true });
      return;
    case "undo":
      await send({ type: "undo" });
      return;
    case "redo":
      await send({ type: "redo" });
      return;
    case "replace":
      await send({ type: "select-next-candidate" });
      if ((await snapshot()).macro !== "N0" && (await snapshot()).macro !== "H0") {
        await send({ type: "confirm-replacement" });
      }
      return;
    case "toggleMode": {
      const mode = (await snapshot()).errorMode;
      await send({ type: "set-error-mode", mode: mode === "high" ? "normal" : "high" });
      return;
    }
    case "clear":
      await send({ type: "clear-frame" });
      return;
    default:
      throw new Error(`Unhandled action: ${action}`);
  }
}

const failures = [];
let checks = 0;
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));

try {
  for (const state of STATES) {
    let passed = 0;
    for (const action of ACTIONS) {
      checks += 1;
      try {
        await resetTo(state);
        const before = await snapshot();
        assert(before?.macro === state, `Fixture for ${state} produced ${before?.macro}`);
        assert(before.lastError === null, `Fixture for ${state} left an error`);
        assert(before.domText === before.text, `${state} fixture DOM diverged from kernel`);

        const expectation = TABLE[state][action];
        if (action === "enter") {
          const [afterMacro, finalText, finalCursor, finalAnchor, payload] = expectation;
          await send({ type: "press-enter" });
          const mid = await snapshot();
          const shouldCommit = state === "N0" || state === "N1" || state === "H0" || state === "H1";
          assert(mid.lastError === null, `${state} × enter left an error: ${mid.lastError}`);
          if (shouldCommit) {
            assert(mid.macro === "C" && mid.pending === true, `${state} × enter should enter COMMITTING`);
            assert(mid.lastCommit === payload, `${state} × enter payload mismatch: ${mid.lastCommit}`);
            assert(mid.text === before.text, `${state} × enter must keep frame while host write is pending`);
            assert(mid.domText === before.text, `${state} × enter DOM must stay stable while pending`);
            // Local browser transport has no target editor; explicitly finish
            // the in-memory transaction to observe the post-commit state.
            await page.evaluate(() => window.__stateFormalDev.client.finishCommit());
          } else {
            assert(mid.macro === "H1", `${state} × enter should only settle the fence/window`);
            assert(mid.pending === false, `${state} × enter must not commit in this state`);
            assert(mid.lastCommit === null, `${state} × enter should not produce a payload`);
          }
          const after = await snapshot();
          assert(after.lastError === null, `${state} × enter post-state error: ${after.lastError}`);
          assert(after.macro === afterMacro, `${state} × enter: expected ${afterMacro}, got ${after.macro}`);
          assert(after.text === finalText, `${state} × enter text: ${JSON.stringify(after.text)}`);
          assert(after.cursor === finalCursor, `${state} × enter cursor: ${after.cursor}`);
          assert(after.anchor === finalAnchor, `${state} × enter anchor: ${after.anchor}`);
          assert(after.domText === finalText, `${state} × enter DOM: ${JSON.stringify(after.domText)}`);
          assert(after.errorMode === before.errorMode, `${state} × enter must preserve error mode`);
        } else {
          const [nextMacro, nextText, nextCursor, nextAnchor] = expectation;
          await perform(action);
          const after = await snapshot();
          assert(after.lastError === null, `${state} × ${action} error: ${after.lastError}`);
          assert(after.macro === nextMacro, `${state} × ${action}: expected ${nextMacro}, got ${after.macro}`);
          assert(after.text === nextText, `${state} × ${action} text: ${JSON.stringify(after.text)}`);
          assert(after.cursor === nextCursor, `${state} × ${action} cursor: ${after.cursor}`);
          assert(after.anchor === nextAnchor, `${state} × ${action} anchor: ${after.anchor}`);
          assert(after.domText === nextText, `${state} × ${action} DOM: ${JSON.stringify(after.domText)}`);
          assert(after.pending === false, `${state} × ${action} unexpectedly left commit pending`);
        }
        passed += 1;
      } catch (error) {
        failures.push(`${state} × ${action}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    console.log(`  ${state} ${MODEL_NAMES[state]}: ${passed}/${ACTIONS.length} actions passed`);
  }

  // Guard coverage: the same few macro states have boundary conditions that
  // change which edge is taken. These are not extra states; each row checks a
  // guard on an action already listed in the matrix above.
  const high = { type: "set-error-mode", mode: "high" };
  const typeChar = (text) => ({ type: "insert-text", text });
  const guards = [
    {
      name: "N1 single-character Backspace reaches N0",
      setup: [typeChar("甲")],
      actions: [{ type: "delete-backward" }],
      expected: { macro: "N0", text: "", cursor: 0, anchor: null },
    },
    {
      name: "N1 single-character Delete at the caret reaches N0",
      setup: [typeChar("甲")],
      actions: [
        { type: "move", direction: -1, extend: false },
        { type: "delete-forward" },
      ],
      expected: { macro: "N0", text: "", cursor: 0, anchor: null },
    },
    {
      name: "H1 single-character Backspace reaches H0",
      setup: [typeChar("甲"), high],
      actions: [{ type: "delete-backward" }],
      expected: { macro: "H0", text: "", cursor: 0, anchor: null },
    },
    {
      name: "H2 Backspace can empty text but keeps the open fence",
      setup: [high, typeChar("甲")],
      actions: [{ type: "delete-backward" }],
      expected: { macro: "H2", text: "", cursor: 0, anchor: null, fence: "open" },
    },
    {
      name: "H3 Backspace can empty text but keeps the processing window",
      setup: [high, typeChar("甲"), { type: "press-space" }],
      actions: [{ type: "delete-backward" }],
      expected: { macro: "H3", text: "", cursor: 0, anchor: null, fence: "window" },
    },
    {
      name: "N1 Enter away from the clean tail only returns to tail",
      setup: [typeChar("甲"), typeChar("乙")],
      actions: [
        { type: "move", direction: -1, extend: false },
        { type: "press-enter" },
      ],
      expected: { macro: "N1", text: "甲乙", cursor: 2, anchor: null, pending: false },
    },
    {
      name: "N1 Enter with a selection collapses it and does not commit",
      setup: [typeChar("甲"), typeChar("乙")],
      actions: [
        { type: "move", direction: -1, extend: true },
        { type: "press-enter" },
      ],
      expected: { macro: "N1", text: "甲乙", cursor: 2, anchor: null, pending: false },
    },
    {
      name: "H3 Enter away from the tail still only settles the window",
      setup: [high, typeChar("甲"), typeChar("乙"), { type: "press-space" }],
      actions: [
        { type: "move", direction: -1, extend: false },
        { type: "press-enter" },
      ],
      expected: { macro: "H1", text: "甲乙", cursor: 2, anchor: null, fence: null },
    },
    {
      name: "H0 Space is a silent consumed no-op",
      setup: [high],
      actions: [{ type: "press-space" }],
      expected: { macro: "H0", text: "", cursor: 0, anchor: null, errorMode: "high" },
    },
  ];
  let guardPassed = 0;
  for (const guard of guards) {
    checks += 1;
    try {
      await resetTo("N0");
      for (const command of guard.setup) await send(command);
      for (const command of guard.actions) await send(command);
      const after = await snapshot();
      assert(after.lastError === null, `guard raised ${after.lastError}`);
      for (const [key, value] of Object.entries(guard.expected)) {
        assert(
          after[key] === value,
          `${guard.name}: ${key} expected ${JSON.stringify(value)}, got ${JSON.stringify(after[key])}`,
        );
      }
      assert(after.domText === after.text, `${guard.name}: DOM diverged from kernel`);
      guardPassed += 1;
    } catch (error) {
      failures.push(`${guard.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`  Guard/boundary cases: ${guardPassed}/${guards.length} passed`);

  assert(pageErrors.length === 0, `Uncaught page errors during matrix: ${pageErrors.join(" | ")}`);
  const total = STATES.length * ACTIONS.length + guards.length;
  if (failures.length > 0) {
    console.error(`V12 behavior matrix FAILED: ${checks - failures.length}/${total} cells passed`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  } else {
    console.log(
      `V12 behavior matrix passed: ${STATES.length} states × ${ACTIONS.length} action classes = ${STATES.length * ACTIONS.length} cells, plus ${guards.length} guard cases; ` +
        "no character-level states used; COMMITTING covered by host unit model tests",
    );
  }
} finally {
  await browser.close();
}
