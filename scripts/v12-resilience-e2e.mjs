import { chromium } from "playwright-core";

/**
 * Property/adversarial layer for the behaviour model:
 * - hostile text is data, never markup or executable code
 * - Unicode controls and giant payloads do not corrupt the frame
 * - untrusted replacement configuration cannot pollute prototypes
 * - a seeded mixed-operation fuzz maintains cross-layer invariants
 *
 * Real host transaction serialization and preview/document isolation are
 * covered by the Vitest host tests and the VS Code extension-host smoke.
 */

const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const edgePath = process.env.EDGE_PATH;
const browser = await chromium.launch(
  edgePath ? { executablePath: edgePath, headless: true } : { channel: "msedge", headless: true },
);
const completed = [];
let current = "";
const pageErrors = [];

function assert(condition, message) {
  if (!condition) throw new Error(`${current}: ${message}`);
}

async function open() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 440 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => pageErrors.push(`${current}: ${error.message}`));
  await page.goto(`${base}/formal.html?ui=v12`, { waitUntil: "networkidle" });
  await page.locator(".editor-content").click();
  return page;
}

const wait = (page, ms = 220) => page.waitForTimeout(ms);

async function run(name, fn) {
  current = name;
  const page = await open();
  try {
    await fn(page);
    completed.push(name);
  } finally {
    await page.close();
  }
}

try {
  await run("hostile markup pasted as ordinary text stays inert and commits literally", async (page) => {
    const payload =
      '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script><svg onload="window.__xss=3"></svg>&lt;b&gt;';
    await page.keyboard.insertText(payload);
    await wait(page, 320);
    const state = await page.evaluate(() => {
      const dev = window.__stateFormalDev;
      const content = document.querySelector(".editor-content");
      return {
        text: dev.runtime.text,
        dom: content?.textContent,
        tags: content?.querySelectorAll("img,script,svg,iframe,object,embed,b").length ?? -1,
        xss: window.__xss ?? null,
        error: dev.lastError ?? null,
      };
    });
    assert(state.error === null, `typing literal markup should not error: ${state.error}`);
    assert(state.text === payload, "hostile markup must be stored verbatim as draft text");
    assert(state.dom === payload, "hostile markup must render as text, not DOM elements");
    assert(state.tags === 0 && state.xss === null, `injected markup executed or created nodes: ${JSON.stringify(state)}`);
    await page.keyboard.press("Enter");
    await wait(page, 80);
    const committed = await page.evaluate(() => {
      const dev = window.__stateFormalDev;
      const payload = dev.lastCommit?.insertedText ?? null;
      const pending = dev.runtime.commitPending;
      dev.client.finishCommit();
      return { payload, pending };
    });
    assert(committed.pending === true, "Enter should enter COMMITTING");
    assert(committed.payload === `${payload}\n`, "commit payload must be the literal hostile text plus newline");
    const after = await page.evaluate(() => ({
      text: window.__stateFormalDev.runtime.text,
      dom: document.querySelector(".editor-content")?.textContent,
      xss: window.__xss ?? null,
      tags: document.querySelector(".editor-content")?.querySelectorAll("img,script,svg,iframe,object,embed,b").length ?? -1,
    }));
    assert(after.text === "" && after.dom === "" && after.xss === null && after.tags === 0, "cleared frame must contain no payload residue");
  });

  await run("bidi, zero-width, BOM and grapheme clusters survive without corruption", async (page) => {
    const payload = "A\u202Egnp.exe\u202C\u200B\uFEFF👨‍👩‍👧‍👦e\u0301\u2066RTL\u2069";
    await page.keyboard.insertText(payload);
    await wait(page, 300);
    const state = await page.evaluate(() => ({
      text: window.__stateFormalDev.runtime.text,
      dom: document.querySelector(".editor-content")?.textContent,
      error: window.__stateFormalDev.lastError ?? null,
      overflow: document.querySelector(".editor-viewport")?.scrollLeft ?? 0,
    }));
    assert(state.error === null, `control characters should not raise: ${state.error}`);
    assert(state.text === payload, "all Unicode code points and grapheme clusters must be preserved exactly");
    assert(state.dom === payload, "DOM text must match the kernel for hostile Unicode");
    // Mode switches and undo/redo must not split surrogate pairs or crash on
    // format controls. We verify the string remains identical after a roundtrip.
    await page.keyboard.press("F3");
    await wait(page, 180);
    await page.keyboard.press("F3");
    await wait(page, 180);
    let after = await page.evaluate(() => window.__stateFormalDev.runtime.text);
    assert(after === payload, "mode roundtrip altered Unicode content");
    await page.keyboard.press("Control+z");
    await wait(page, 160);
    await page.keyboard.press("Control+y");
    await wait(page, 180);
    after = await page.evaluate(() => window.__stateFormalDev.runtime.text);
    assert(after === payload, "undo/redo altered Unicode content");
    await page.keyboard.press("Control+a");
    await wait(page, 140);
    await page.keyboard.press("Backspace");
    await wait(page, 220);
    const cleared = await page.evaluate(() => ({
      text: window.__stateFormalDev.runtime.text,
      dom: document.querySelector(".editor-content")?.textContent,
      error: window.__stateFormalDev.lastError ?? null,
    }));
    assert(cleared.error === null && cleared.text === "" && cleared.dom === "", `select-all deletion should cleanly reset: ${JSON.stringify(cleared)}`);
  });

  await run("__proto__/constructor keys in untrusted config are rejected without prototype pollution", async (page) => {
    const result = await page.evaluate(() => {
      const dev = window.__stateFormalDev;
      const before = dev.runtime.config.items.length;
      const attempts = [
        JSON.parse('{"replacements":["甲乙"],"aliases":{"__proto__":["污染"]}}'),
        JSON.parse('{"replacements":["甲乙"],"aliases":{"constructor":["污染"]}}'),
      ];
      const errors = [];
      for (const config of attempts) {
        dev.lastError = null;
        dev.client.send({ type: "set-config", config });
        errors.push(dev.lastError);
      }
      return {
        errors,
        before,
        after: dev.runtime.config.items.length,
        polluted: ({}).polluted ?? null,
        protoPolluted: Object.prototype.polluted ?? null,
        protoIsObject: typeof ({}).__proto__ === "object",
        text: dev.runtime.text,
      };
    });
    assert(result.errors.every((entry) => typeof entry === "string" && entry.length > 0), `special keys should be rejected: ${JSON.stringify(result.errors)}`);
    assert(result.before === result.after, "rejected configs must not partially replace the active config");
    assert(result.polluted === null && result.protoPolluted === null && result.protoIsObject, "Object prototype must stay intact");
    assert(result.text === "", "config attacks must not alter text");
    // The editor remains usable with its original working configuration.
    await page.keyboard.type("他", { delay: 20 });
    await wait(page, 250);
    assert((await page.evaluate(() => window.__stateFormalDev.runtime.text)) === "他", "editor should keep working after rejected config attacks");
    assert((await page.locator(".cand .word").count()) >= 1, "original alias config should still produce candidates");
  });

  await run("oversized markup-like paste is handled as bounded single-token text and can be cleared", async (page) => {
    const payload = "<x a='1'>&\"'".repeat(4000); // 40,000 chars, no whitespace
    const started = Date.now();
    await page.keyboard.insertText(payload);
    await page.waitForFunction((length) => window.__stateFormalDev?.runtime.text.length === length, payload.length, { timeout: 12000 });
    const elapsed = Date.now() - started;
    const state = await page.evaluate((expected) => {
      const dev = window.__stateFormalDev;
      const content = document.querySelector(".editor-content");
      return {
        exact: dev.runtime.text === expected,
        domExact: content?.textContent === expected,
        length: dev.runtime.text.length,
        domNodes: content?.childElementCount ?? -1,
        nonSpanElements: [...(content?.querySelectorAll("*") ?? [])].filter((element) => element.tagName !== "SPAN").length,
        dangerous: content?.querySelectorAll("img,script,svg,iframe,object,embed,a").length ?? -1,
        error: dev.lastError ?? null,
      };
    }, payload);
    assert(state.error === null, `oversized paste error: ${state.error}`);
    assert(state.exact && state.length === payload.length, `text altered: ${state.length}/${payload.length}`);
    assert(state.domExact, "DOM should contain the exact oversized payload as text");
    assert(
      state.nonSpanElements === 0 && state.dangerous === 0,
      `markup-like payload should only produce text spans: ${JSON.stringify(state)}`,
    );
    assert(elapsed < 8000, `oversized paste took too long: ${elapsed}ms`);
    await page.evaluate(() => window.__stateFormalDev.client.send({ type: "clear-frame" }));
    await wait(page, 180);
    const cleared = await page.evaluate(() => ({
      text: window.__stateFormalDev.runtime.text,
      dom: document.querySelector(".editor-content")?.textContent,
      len: document.querySelector(".editor-content")?.textContent?.length,
      error: window.__stateFormalDev.lastError ?? null,
    }));
    assert(cleared.error === null && cleared.text === "" && cleared.dom === "", "oversized frame must clear back to empty");
    console.log(`    oversized payload: ${payload.length} chars settled in ${elapsed}ms`);
  });

  await run("seeded 900-step mixed-operation fuzz preserves cross-layer invariants and visits every macro state", async (page) => {
    const summary = await page.evaluate(() => {
      const dev = window.__stateFormalDev;
      const runtime = dev.runtime;
      const visited = new Map();
      const counts = {};
      let seed = 0x5eed1234;
      const nextRandom = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 0x100000000;
      };
      const macro = () => {
        if (runtime.commitPending) return "C";
        if (runtime.settings.errorMode === "normal") {
          if (runtime.activeFence !== null) throw new Error("normal mode with active fence");
          return runtime.text.length === 0 ? "N0" : "N1";
        }
        const fence = runtime.activeFence?.lifecycle ?? null;
        if (fence === "open") return "H2";
        if (fence === "window") return "H3";
        if (fence !== null) throw new Error(`unknown fence lifecycle ${fence}`);
        return runtime.text.length === 0 ? "H0" : "H1";
      };
      const observe = (step, action) => {
        const name = macro();
        visited.set(name, (visited.get(name) ?? 0) + 1);
        const dom = document.querySelector(".editor-content")?.textContent ?? null;
        if (dom !== runtime.text) {
          throw new Error(`step ${step} ${action}: DOM/kernel mismatch dom=${JSON.stringify(dom)} kernel=${JSON.stringify(runtime.text)}`);
        }
        if (runtime.cursor < 0 || runtime.cursor > runtime.text.length) {
          throw new Error(`step ${step} ${action}: cursor out of bounds ${runtime.cursor}/${runtime.text.length}`);
        }
        if (runtime.selectionAnchor !== null && (runtime.selectionAnchor < 0 || runtime.selectionAnchor > runtime.text.length)) {
          throw new Error(`step ${step} ${action}: anchor out of bounds ${runtime.selectionAnchor}/${runtime.text.length}`);
        }
        if (runtime.commitPending && runtime.activeFence !== null) {
          throw new Error(`step ${step} ${action}: pending commit with active fence`);
        }
        if (runtime.activeFence !== null && runtime.settings.errorMode !== "high") {
          throw new Error(`step ${step} ${action}: fence active outside high mode`);
        }
        if (dev.lastError !== null) {
          throw new Error(`step ${step} ${action}: kernel error ${dev.lastError}`);
        }
        return name;
      };
      const alphabet = ["甲", "乙", "丙", "他", "她", "它", " ", "<", ">", "&", "😀", "e\u0301"];
      const total = 900;
      for (let step = 0; step < total; step += 1) {
        const roll = Math.floor(nextRandom() * 100);
        let action;
        dev.lastError = null;
        if (roll < 28) {
          action = "type";
          const length = 1 + Math.floor(nextRandom() * 3);
          let text = "";
          for (let i = 0; i < length; i += 1) text += alphabet[Math.floor(nextRandom() * alphabet.length)];
          dev.client.send({ type: "insert-text", text });
        } else if (roll < 38) {
          action = "space";
          dev.client.send({ type: "press-space" });
        } else if (roll < 49) {
          action = "backspace";
          dev.client.send({ type: "delete-backward" });
        } else if (roll < 56) {
          action = "delete-forward";
          dev.client.send({ type: "delete-forward" });
        } else if (roll < 62) {
          action = "move-left";
          dev.client.send({ type: "move", direction: -1, extend: false });
        } else if (roll < 67) {
          action = "move-right";
          dev.client.send({ type: "move", direction: 1, extend: false });
        } else if (roll < 73) {
          action = "select-left";
          dev.client.send({ type: "move", direction: -1, extend: true });
        } else if (roll < 80) {
          action = "undo";
          dev.client.send({ type: "undo" });
        } else if (roll < 86) {
          action = "redo";
          dev.client.send({ type: "redo" });
        } else if (roll < 91) {
          action = "toggle-mode";
          const targetMode = runtime.settings.errorMode === "high" ? "normal" : "high";
          dev.client.send({ type: "set-error-mode", mode: targetMode });
        } else if (roll < 95) {
          action = "replace";
          dev.client.send({ type: "select-next-candidate" });
          dev.client.send({ type: "confirm-replacement" });
        } else if (roll < 98) {
          action = "clear";
          dev.client.send({ type: "clear-frame" });
        } else {
          action = "enter";
          const beforeText = runtime.text;
          dev.client.send({ type: "press-enter" });
          if (runtime.commitPending) {
            const expected = beforeText.length === 0 ? "\n" : `${beforeText}\n`;
            const actual = dev.lastCommit?.insertedText;
            if (actual !== expected) {
              throw new Error(`step ${step} enter: payload ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
            }
            visited.set("C-pre", (visited.get("C-pre") ?? 0) + 1);
            if (macro() !== "C") throw new Error(`step ${step}: pending commit not observed as C`);
            dev.client.finishCommit();
            if (runtime.commitPending) throw new Error(`step ${step}: finishCommit left pending`);
            if (runtime.text !== "") throw new Error(`step ${step}: successful commit did not clear frame`);
            const afterMacro = macro();
            if (afterMacro !== "N0" && afterMacro !== "H0") throw new Error(`step ${step}: unexpected post-commit state ${afterMacro}`);
          }
        }
        const seen = observe(step, action);
        counts[action] = (counts[action] ?? 0) + 1;
        if (!seen) throw new Error(`step ${step}: no macro state`);
      }
      return {
        total,
        visited: Object.fromEntries(visited),
        counts,
        finalMacro: macro(),
        finalLength: runtime.text.length,
      };
    });
    for (const state of ["N0", "N1", "H0", "H1", "H2", "H3", "C-pre"]) {
      assert((summary.visited[state] ?? 0) > 0, `fuzz did not reach modeled state ${state}: ${JSON.stringify(summary.visited)}`);
    }
    assert(summary.total === 900, "fuzzer must run all 900 steps");
    console.log(`    fuzz visited ${JSON.stringify(summary.visited)}; final ${summary.finalMacro} (len=${summary.finalLength})`);
  });

  assert(pageErrors.length === 0, `uncaught page errors: ${pageErrors.join(" | ")}`);
  console.log(`V12 resilience E2E passed (${completed.length} adversarial/property suites)`);
  for (const name of completed) console.log(`  ✓ ${name}`);
} finally {
  await browser.close();
}
