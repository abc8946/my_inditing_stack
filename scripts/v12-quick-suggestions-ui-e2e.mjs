import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.V12_QS_URL ?? "http://127.0.0.1:5173/formal.html?ui=v12&layout=advanced";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1214, height: 300 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const client = window.__stateFormalDev.client;
    window.__qsQueries = [];
    window.__qsCapture = null;
    client.queryQuickSuggestions = async (raw) => {
      window.__qsQueries.push(raw);
      if (raw !== "renshen") return [];
      return [
        { kind: "captured", target: "妊娠", tones: [4, 1], entry: { id: "a", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 2, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 } },
        { kind: "lexicon", target: "人参", entry: { text: "人参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 10 } },
        { kind: "lexicon", target: "人神", entry: { text: "人神", syllables: ["ren", "shen"], tones: [2, 4], key: "renshen", weight: 9 } },
        { kind: "lexicon", target: "壬申", entry: { text: "壬申", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 8 } },
        { kind: "lexicon", target: "仁参", entry: { text: "仁参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 7 } },
        { kind: "lexicon", target: "认神", entry: { text: "认神", syllables: ["ren", "shen"], tones: [4, 4], key: "renshen", weight: 6 } },
      ];
    };
    client.captureQuickSuggestion = (source, target) => { window.__qsCapture = [source, target]; };
  });
  await page.locator(".editor-content").click();
  const popup = page.locator(".v12-quick-suggestions");
  // Ordinary direct Latin typing is not an IME release: no query, no popup.
  await page.keyboard.type("can");
  await page.waitForTimeout(220);
  assert.equal(await page.evaluate(() => window.__qsQueries.length), 0);
  assert.equal(await popup.count(), 0);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "");
  // Real Chromium IME composition through CDP; update data is never read by UI.
  await cdp.send("Input.imeSetComposition", { text: "renshen", selectionStart: 7, selectionEnd: 7 });
  await page.waitForTimeout(160);
  assert.equal(await page.evaluate(() => window.__qsQueries.length), 0, "no query while still composing");
  assert.equal(await popup.count(), 0, "no popup while still composing");
  await cdp.send("Input.insertText", { text: "renshen" });
  await page.waitForTimeout(350);
  assert.deepEqual(await page.evaluate(() => window.__qsQueries), ["renshen"]);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen");
  assert.equal(await popup.isVisible(), true);
  const buttons = popup.locator("button.v12-quick-candidate");
  const currentRow = popup.locator(".is-current-page button.v12-quick-candidate");
  const nextRow = popup.locator(".is-next-page button.v12-quick-candidate");
  assert.equal(await buttons.count(), 6, "current page plus next-page preview are both visible");
  assert.equal(await currentRow.count(), 4);
  assert.equal(await nextRow.count(), 2);
  assert.match(await currentRow.nth(0).innerText(), /^1 ★ 妊娠/);
  assert.match(await currentRow.nth(1).innerText(), /^2 人参/);
  assert.match(await currentRow.nth(3).innerText(), /^4 壬申/);
  assert.match(await nextRow.nth(0).innerText(), /^1 仁参/);
  assert.match(await nextRow.nth(1).innerText(), /^2 认神/);
  const captureLed = popup.locator(".v12-quick-capture-led");
  assert.equal(await captureLed.getAttribute("data-capture-enabled"), "true");
  assert.equal(await captureLed.innerText(), "●");
  await captureLed.click();
  assert.equal(await captureLed.getAttribute("data-capture-enabled"), "false", "capture switch is user-controllable");
  assert.equal(await captureLed.innerText(), "○");
  await captureLed.click();
  assert.equal(await captureLed.getAttribute("data-capture-enabled"), "true");
  await page.keyboard.press(",");
  await page.waitForTimeout(120);
  assert.equal(await currentRow.count(), 2, "comma hands highlight to bottom row without moving it");
  assert.match(await currentRow.nth(0).innerText(), /^1 仁参/);
  assert.match(await currentRow.nth(1).innerText(), /^2 认神/);
  assert.equal(await nextRow.count(), 0, "top preview is blank on the last page until comma wraps");
  assert.equal(await popup.locator(".is-current-page .v12-quick-capture-led").count(), 1, "capture LED moves with highlighted row");
  assert.equal(await popup.locator(".is-next-page .v12-quick-capture-led").count(), 0);
  await page.keyboard.press(",");
  await page.waitForTimeout(120);
  assert.equal(await currentRow.count(), 4, "next comma returns highlight to first page at top");
  assert.match(await currentRow.nth(0).innerText(), /^1 ★ 妊娠/);
  assert.equal(await nextRow.count(), 2);
  assert.match(await nextRow.nth(0).innerText(), /^1 仁参/);
  assert.match(await nextRow.nth(1).innerText(), /^2 认神/);
  assert.equal(await popup.locator(".v12-quick-row").count(), 2, "two fixed rows remain reserved");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  assert.equal(await popup.isVisible(), false, "Esc dismisses without selection");
  assert.equal(await page.evaluate(() => window.__qsCapture), null);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen");
  // Reopen after undo: press digit 1 for top captured candidate.
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(180);
  await page.locator(".editor-content").click();
  await cdp.send("Input.imeSetComposition", { text: "renshen", selectionStart: 7, selectionEnd: 7 });
  await cdp.send("Input.insertText", { text: "renshen" });
  await page.waitForTimeout(350);
  assert.equal(await popup.isVisible(), true);
  await page.keyboard.press("1");
  await page.waitForTimeout(250);
  const after = await page.evaluate(() => ({ text: window.__stateFormalDev.runtime.text, cursor: window.__stateFormalDev.runtime.cursor, capture: window.__qsCapture }));
  assert.equal(after.text, "妊娠");
  assert.equal(after.cursor, 2);
  assert.deepEqual(after.capture, ["renshen", "妊娠"]);
  assert.equal(await popup.isVisible(), false, "numeric selection dismisses popup");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen", "one undo restores released Latin string");

  // Host pushes captured bubbles: they render in a distinct lane, not as replacement anchors.
  const laneInfo = await page.evaluate(() => {
    const ui = window.__stateFormalDev.ui;
    const client = window.__stateFormalDev.client;
    window.__qsMove = null;
    client.moveQuickSuggestion = (id, placement) => { window.__qsMove = [id, placement]; };
    window.__qsRestore = null;
    client.restoreQuickSuggestion = (id) => { window.__qsRestore = id; };
    window.__qsTrash = null;
    client.trashQuickSuggestion = (id) => { window.__qsTrash = id; };
    ui.quickEntries = [
      { id: "captured-1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 3, enabled: true, row: 0, x: 12, color: "#55c6c0", createdAt: 1, updatedAt: 1 },
      { id: "manual-2", target: "璀璨", triggers: ["cuican"], origin: "manual", count: 0, enabled: true, row: 1, x: 40, createdAt: 1, updatedAt: 1 },
      { id: "hidden-3", target: "停用词", triggers: ["x"], origin: "auto", count: 1, enabled: false, row: 2, x: 0, createdAt: 1, updatedAt: 1 },
    ];
    ui.renderFunctionPane(ui.currentView);
    ui.renderQuickLane(ui.currentView);
    return { title: ui.functionPane.querySelector(".v12-quick-lane span")?.textContent, bubbles: [...ui.functionPane.querySelectorAll(".v12-quick-bubble")].map((b) => ({ text: b.textContent, id: b.dataset.quickSuggestion, row: b.dataset.row, border: b.style.borderStyle, color: b.style.color })) };
  });
  // Quick bubbles now live directly in the normal three-row panel; the old standalone lane title is intentionally gone.
  assert.deepEqual(laneInfo.bubbles.map((b) => b.text), ["✦ 妊娠", "＋ 璀璨"]);
  assert.ok(laneInfo.bubbles.every((b) => b.border === "dashed"), "captured bubbles have independent dashed visual language");
  assert.deepEqual(laneInfo.bubbles.map((b) => b.row), ["0", "1"]);
  assert.equal(await page.locator(".v12-quick-restore").count(), 0, "no bottom disabled quick pill");
  assert.equal(await page.locator(".v12-quick-bubble").count(), 2, "only enabled quick suggestions live in the lane");
  const quickFolder = page.locator(".v12-quick-folder");
  assert.equal(await quickFolder.count(), 1);
  assert.equal((await quickFolder.locator(".badge").innerText()).trim(), "1");
  assert.equal(await quickFolder.locator(".v12-folder-cap").count(), 1);
  await quickFolder.locator(".v12-folder-cap").click();
  assert.equal(await page.evaluate(() => window.__qsRestore), "hidden-3", "disabled quick suggestion restores from its folder cap");
  await page.locator(".v12-quick-folder .v12-folder-toggle").click({ force: true });
  const quickDrawer = page.locator(".v12-quick-folder-drawer");
  await quickDrawer.waitFor({ state: "visible" });
  assert.match(await quickDrawer.innerText(), /停用快捷建议/);
  assert.match(await quickDrawer.innerText(), /停用词/);
  await page.evaluate(() => { window.__qsRestore = null; });
  await quickDrawer.locator("[data-action='restore-dormant-quick']").click();
  assert.equal(await page.evaluate(() => window.__qsRestore), "hidden-3", "dormant quick item restores from folder drawer list");
  await page.locator(".v12-quick-folder-drawer [data-action='close-quick-folder']").click();
  assert.equal(await page.locator(".v12-quick-folder-drawer").count(), 0);
  await page.locator(".v12-quick-bubble[data-quick-suggestion='captured-1']").click({ button: "right" });
  assert.equal(await page.evaluate(() => window.__qsTrash), "captured-1", "right-click on enabled quick bubble requests disable without deleting data");
  await page.locator(".v12-quick-bubble[data-quick-suggestion='captured-1']").click();
  const moved = await page.evaluate(() => window.__qsMove);
  assert.deepEqual(moved, ["captured-1", { row: 1, x: 12, color: "#55c6c0" }], "clicking quick bubble requests next row while retaining x/color");
  // Simulate host re-broadcast after promotion to row 2.
  const promoted = await page.evaluate(() => {
    const ui = window.__stateFormalDev.ui;
    ui.quickEntries = ui.quickEntries.map((e) => e.id === "captured-1" ? { ...e, row: 2 } : e);
    ui.renderQuickLane(ui.currentView);
    const bubble = ui.functionPane.querySelector(".v12-quick-bubble[data-quick-suggestion='captured-1']");
    return { row: bubble.dataset.row, background: bubble.style.background, title: bubble.title };
  });
  assert.equal(promoted.row, "2");
  assert.match(promoted.title, /第三行：具备高谬自动替换资格/);
  assert.match(promoted.background, /rgba\(85, 198, 192, 0\.18\)/);

  // Advanced-only compact toolbar controls and their transient popovers.
  const quickMenuBtn = page.locator(".v12-quick-menu-btn");
  assert.equal(await quickMenuBtn.getAttribute("tabindex"), "0", "quick command button is reachable in ambient Tab order");
  assert.equal(await page.locator(".v12-voice-toggle-btn").getAttribute("tabindex"), "0", "voice main button is one ambient stop");
  assert.equal(await page.locator(".v12-voice-menu-btn").getAttribute("tabindex"), "-1", "voice dropdown arrow stays outside ambient Tab");
  const toolbar = await page.evaluate(() => {
    const top = document.querySelector(".rl-top");
    return { ys: [...top.children].filter((el) => el.getBoundingClientRect().width > 0).map((el) => Math.round(el.getBoundingClientRect().y + el.getBoundingClientRect().height / 2)), scrollWidth: top.scrollWidth, clientWidth: top.clientWidth, deleteText: top.querySelector(".v12-delete-unit-btn")?.textContent, deleteLabel: top.querySelector(".v12-delete-unit-btn")?.getAttribute("aria-label") };
  });
  assert.ok(Math.max(...toolbar.ys) - Math.min(...toolbar.ys) <= 1, "all advanced toolbar controls are vertically on one row");
  assert.ok(toolbar.scrollWidth <= toolbar.clientWidth, "compact toolbar fits without clipping");
  assert.match(toolbar.deleteText, /^⌫ (字符|Token)(·独立)?$/, "Backspace switch omits visible 跟随 text");
  assert.ok(!toolbar.deleteText.includes("跟随"), "visible follow wording removed");
  assert.match(toolbar.deleteLabel, /^Backspace：(跟随)?(字符|Token)/, "accessible title retains full follow semantics");
  assert.match(await quickMenuBtn.innerText(), /^◈\s*快捷建议\s*2$/, "quick suggestion button has explicit text hint plus count");
  assert.match(await quickMenuBtn.getAttribute("aria-label"), /已启用 2 项/);
  assert.match(await page.locator(".v12-voice-split").innerText(), /语音优化/, "voice control is not just an indicator light");
  await quickMenuBtn.click();
  const quickPop = page.locator(".v12-quick-menu-pop");
  await quickPop.waitFor({ state: "visible" });
  assert.equal(await quickMenuBtn.getAttribute("aria-expanded"), "true");
  assert.equal(await quickPop.locator("button[data-action='quick-menu-cycle']").count(), 2);
  assert.equal(await quickPop.locator("button[data-action='quick-menu-restore']").count(), 1);
  assert.match(await quickPop.innerText(), /停用词/);
  await quickPop.locator("button[data-action='quick-menu-cycle'][data-id='captured-1']").click();
  assert.deepEqual(await page.evaluate(() => window.__qsMove), ["captured-1", { row: 0, x: 12, color: "#55c6c0" }], "management popover cycles row 2 back to row 0 while keeping x/color");
  await quickPop.locator("button[data-action='quick-menu-trash'][data-id='captured-1']").click();
  assert.equal(await page.evaluate(() => window.__qsTrash), "captured-1");
  await quickPop.locator("button[data-action='quick-menu-restore'][data-id='hidden-3']").click();
  assert.equal(await page.evaluate(() => window.__qsRestore), "hidden-3");
  await page.locator(".editor-content").click({ position: { x: 500, y: 15 } });
  await page.waitForTimeout(80);
  assert.equal(await quickPop.count(), 0, "click outside closes management popover");

  const voiceToggleBtn = page.locator(".v12-voice-toggle-btn");
  const voiceBtn = page.locator(".v12-voice-menu-btn");
  assert.equal(await voiceToggleBtn.isDisabled(), true, "voice toggle is inactive in normal mode");
  assert.equal(await voiceBtn.isDisabled(), true, "voice config arrow is inactive in normal mode");
  await page.evaluate(() => window.__stateFormalDev.ui.dispatch({ type: "set-error-mode", mode: "high" }));
  await page.waitForTimeout(140);
  assert.equal(await voiceToggleBtn.isEnabled(), true);
  assert.equal(await voiceBtn.isEnabled(), true);
  assert.equal(await voiceToggleBtn.getAttribute("aria-pressed"), "false");
  const voicePop = page.locator(".v12-voice-menu-pop");
  // Main part toggles in one click and does not open configuration.
  await voiceToggleBtn.click();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.settings.voiceSuiteEnabled), true, "one click enables voice optimization");
  assert.equal(await voiceToggleBtn.getAttribute("aria-pressed"), "true");
  assert.equal(await voicePop.count(), 0, "toggle click does not open dropdown");
  await voiceToggleBtn.click();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.settings.voiceSuiteEnabled), false, "second click disables voice optimization");
  assert.equal(await voiceToggleBtn.getAttribute("aria-pressed"), "false");
  await voiceToggleBtn.click();
  await page.waitForTimeout(80);
  // Arrow opens configuration only; the menu reflects current state without duplicating the switch.
  await voiceBtn.click();
  await voicePop.waitFor({ state: "visible" });
  assert.match(await voicePop.innerText(), /已开启/);
  assert.equal(await voicePop.locator("[data-action='toggle-voice-suite']").count(), 0, "config menu does not duplicate on/off switch");
  await page.locator(".v12-voice-menu-pop [data-action='set-voice-punctuation'][data-value='clear']").click();
  await page.locator(".v12-voice-menu-pop [data-action='set-voice-numbers'][data-value='chinese']").click();
  const voiceApplied = await page.evaluate(() => ({ settings: window.__stateFormalDev.runtime.settings, saved: JSON.parse(localStorage.getItem("v12.voiceSuite")) }));
  assert.equal(voiceApplied.settings.voicePunctuationMode, "clear");
  assert.equal(voiceApplied.settings.voiceNumberMode, "chinese");
  assert.deepEqual(voiceApplied.saved, { enabled: true, punctuation: "clear", numbers: "chinese" });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  assert.equal(await page.locator(".v12-voice-menu-pop").count(), 0, "Esc closes voice popover");

  // Experimental quick-suggestion UIs are entirely hidden in novice layout.
  await page.evaluate(() => window.__stateFormalDev.ui.setLayout("novice"));
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".v12-ext-controls").count(), 0);
  assert.equal(await page.locator(".v12-quick-lane").count(), 0);
  assert.equal(await page.locator(".v12-quick-suggestions:visible").count(), 0);

  // Managed ordinary bubbles and quick bubbles share the original 3-row panel:
  // red third-row threshold divider stays visible and no bubble covers another.
  await page.evaluate(() => {
    const d = window.__stateFormalDev;
    d.ui.setLayout("advanced");
    d.client.send({ type: "set-config", config: { replacements: ["_张三", "_张叁"], aliases: { _他: ["他", "她", "它"], _某: ["甲", "乙"] } } });
    d.client.send({ type: "set-bubble-layout", layout: { "normal:张叁": { row: 2, x: 100, color: "#e8c84b" }, "alias:他": { row: 0, x: 10 }, "alias:某": { row: 1, x: 50 } } });
  });
  await page.waitForTimeout(750);
  const managed = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const panel = document.querySelector(".v12-bubble-panel");
    const divider = document.querySelector(".v12-bubble-divider");
    const quick = [...document.querySelectorAll(".v12-quick-bubble")];
    const ordinary = [...document.querySelectorAll(".v12-bubble-panel > .v12-bubble")];
    return {
      managed: window.__stateFormalDev.ui.currentView.state.managedActivation,
      standaloneLane: document.querySelectorAll(".fn-pane > .v12-quick-lane").length,
      nestedLane: panel?.querySelectorAll(":scope > .v12-quick-lane-panel").length,
      panel: panel ? rect(panel) : null,
      divider: divider ? { ...rect(divider), background: getComputedStyle(divider).backgroundColor } : null,
      quick: quick.map((el) => ({ text: el.textContent, row: el.dataset.row, ...rect(el) })),
      ordinary: ordinary.map((el) => ({ text: el.textContent, ...rect(el) })),
      ordinaryFolder: rect(document.querySelector("[data-bubble-folder]")),
      quickFolder: rect(document.querySelector("[data-quick-folder]")),
      quickFolderBadge: document.querySelector("[data-quick-folder] .badge")?.textContent?.trim(),
      enter: (() => { const b = document.querySelector(".rl-enter-row .rl-row.enter"); return b ? { ...rect(b), right: getComputedStyle(b.closest(".rl-column")).paddingLeft } : null; })(),
      topBorder: getComputedStyle(document.querySelector(".rl-top")).borderBottom,
    };
  });
  assert.equal(managed.managed, true);
  assert.equal(managed.standaloneLane, 0, "old separate strip must not paint over managed panel");
  assert.equal(managed.nestedLane, 1);
  assert.ok(managed.divider && managed.divider.background === "rgb(224, 87, 87)" && managed.divider.h === 1, "red third-row hint divider restored");
  assert.equal(managed.divider.y + managed.panel.y * 0, managed.panel.y + 43, "red divider sits at the original third-row threshold");
  assert.match(managed.topBorder, /^1px solid/);
  assert.ok(managed.quick.length >= 2);
  assert.ok(managed.ordinaryFolder.w <= 44 && managed.ordinaryFolder.h <= 31, "ordinary folder is compact");
  assert.ok(managed.quickFolder.w <= 44 && managed.quickFolder.h <= 31, "quick folder is compact");
  assert.equal(managed.quickFolderBadge, "1", "dormant quick suggestion is represented in its folder count");
  assert.ok(managed.ordinaryFolder.y + managed.ordinaryFolder.h <= managed.quickFolder.y, "two folders are vertically stacked without overlap");
  assert.ok(managed.quickFolder.y + managed.quickFolder.h <= managed.panel.y + managed.panel.h, "folders fit inside the panel");
  assert.ok(managed.enter && managed.enter.right === "57px", "right column reserves a left rail for folders");
  for (const folder of [managed.ordinaryFolder, managed.quickFolder]) assert.ok(folder.x + folder.w <= managed.enter.x || folder.x >= managed.enter.x + managed.enter.w || folder.y + folder.h <= managed.enter.y || folder.y >= managed.enter.y + managed.enter.h, "folders do not overlap the Enter action");
  for (const q of managed.quick) {
    assert.equal(q.y, managed.panel.y + Number(q.row) * 22, `quick bubble ${q.text} aligned to persisted row`);
    for (const o of managed.ordinary) assert.ok(q.x + q.w <= o.x || o.x + o.w <= q.x || q.y + q.h <= o.y || o.y + o.h <= q.y, `quick ${q.text} overlaps ordinary ${o.text}`);
  }
  for (let i = 0; i < managed.quick.length; i++) for (let j = i + 1; j < managed.quick.length; j++) {
    const a = managed.quick[i], z = managed.quick[j];
    assert.ok(a.x + a.w <= z.x || z.x + z.w <= a.x || a.y + a.h <= z.y || z.y + z.h <= a.y, `quick bubbles overlap: ${a.text} / ${z.text}`);
  }
  await page.screenshot({ path: "artifacts/quick-suggestion-ui-v8-unified-panel.png" });
  console.log("quick suggestion UI E2E: passed");
  await context.close();
} finally { await browser.close(); }
