import assert from "node:assert/strict";
import { chromium } from "playwright-core";

/**
 * Fresh end-to-end acceptance pass for the final V12 features.
 * Run an isolated Vite server, then:
 *   V12_SCENARIOS_URL=http://127.0.0.1:5212/formal.html?ui=v12&layout=advanced
 *   pnpm scenarios:final
 */
const url = process.env.V12_SCENARIOS_URL ?? "http://127.0.0.1:5173/formal.html?ui=v12&layout=advanced";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const passed = [];

const lex = (target, tones) => ({ kind: "lexicon", target, tones, entry: { text: target, syllables: ["ren", "shen"], tones, key: "renshen", weight: 10 } });
const CANDIDATES = [
  { kind: "captured", target: "妊娠", tones: [4, 1], entry: { id: "saved", target: "妊娠", triggers: ["renshen"], origin: "manual", count: 2, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 } },
  lex("人参", [2, 1]), lex("人神", [2, 4]), lex("壬申", [2, 1]),
  lex("仁参", [2, 1]), lex("认神", [4, 4]), lex("任神", [4, 4]), lex("壬身", [2, 1]),
  lex("人肾", [2, 4]), lex("壬参", [2, 1]),
];
const QUICK = [
  { id: "q-captured", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 3, enabled: true, row: 0, x: 0, color: "#55c6c0", createdAt: 1, updatedAt: 1 },
  { id: "q-manual", target: "璀璨", triggers: ["cuican"], origin: "manual", count: 0, enabled: true, row: 2, x: 40, createdAt: 1, updatedAt: 1 },
  { id: "q-sleep", target: "旧词", triggers: ["jiuci"], origin: "both", count: 1, enabled: false, row: 1, x: 0, createdAt: 1, updatedAt: 1 },
];

async function test(name, fn) {
  const context = await browser.newContext({ viewport: { width: 1214, height: 330 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    await fn(page, context);
    assert.deepEqual(pageErrors, [], `uncaught page errors in ${name}`);
    passed.push(name);
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n${error?.stack ?? error}`);
    throw error;
  } finally {
    await context.close();
  }
}

async function installProvider(page, candidates = CANDIDATES) {
  await page.evaluate((items) => {
    const d = window.__stateFormalDev;
    window.__queried = [];
    window.__captured = [];
    window.__gatewayCalls = [];
    d.client.queryQuickSuggestions = async (raw) => { window.__queried.push(raw); return raw === "renshen" ? items : []; };
    d.client.captureQuickSuggestion = (source, target) => { window.__captured.push([source, target]); };
  }, candidates);
}

async function installFakeQuickHost(page, initial = QUICK) {
  await page.evaluate((entries) => {
    const d = window.__stateFormalDev;
    d.ui.quickEntries = entries;
    window.__gatewayCalls = window.__gatewayCalls ?? [];
    const record = (type, payload) => { window.__gatewayCalls.push({ type, ...payload }); };
    d.client.moveQuickSuggestion = (id, placement) => {
      record("move", { id, placement });
      d.ui.quickEntries = d.ui.quickEntries.map((e) => e.id === id ? { ...e, ...placement, enabled: true } : e);
      d.ui.renderFunctionPane(d.ui.currentView);
    };
    d.client.trashQuickSuggestion = (id) => {
      record("trash", { id });
      d.ui.quickEntries = d.ui.quickEntries.map((e) => e.id === id ? { ...e, enabled: false } : e);
      d.ui.renderFunctionPane(d.ui.currentView);
    };
    d.client.restoreQuickSuggestion = (id) => {
      record("restore", { id });
      d.ui.quickEntries = d.ui.quickEntries.map((e) => e.id === id ? { ...e, enabled: true } : e);
      d.ui.renderFunctionPane(d.ui.currentView);
    };
    d.ui.renderFunctionPane(d.ui.currentView);
  }, initial);
}

async function imeFallback(page, cdp, raw) {
  await cdp.send("Input.imeSetComposition", { text: raw, selectionStart: raw.length, selectionEnd: raw.length });
  await page.waitForTimeout(90);
  await cdp.send("Input.insertText", { text: raw });
  await page.waitForTimeout(320);
}

try {
  console.log("Final user scenarios (real Chromium / V12):");

  await test("普通英文直接键入不触发；真实IME释放后才查询并显示两行候选", async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await installProvider(page);
    await page.locator(".editor-content").click();
    await page.keyboard.type("can");
    await page.waitForTimeout(180);
    assert.deepEqual(await page.evaluate(() => window.__queried), []);
    assert.equal(await page.locator(".v12-quick-suggestions:visible").count(), 0);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(120);
    await cdp.send("Input.imeSetComposition", { text: "renshen", selectionStart: 7, selectionEnd: 7 });
    await page.waitForTimeout(120);
    assert.deepEqual(await page.evaluate(() => window.__queried), [], "no query/preedit read while composing");
    assert.equal(await page.locator(".v12-quick-suggestions:visible").count(), 0);
    await cdp.send("Input.insertText", { text: "renshen" });
    await page.waitForTimeout(350);
    assert.deepEqual(await page.evaluate(() => window.__queried), ["renshen"]);
    const popup = page.locator(".v12-quick-suggestions");
    assert.equal(await popup.isVisible(), true);
    const current = popup.locator(".is-current-page .v12-quick-candidate");
    const preview = popup.locator(".is-next-page .v12-quick-candidate");
    assert.equal(await current.count(), 4);
    assert.equal(await preview.count(), 4);
    assert.match(await current.nth(0).innerText(), /^1 ★ 妊娠 · 41$/);
    assert.match(await current.nth(1).innerText(), /^2 人参 · 21$/);
    assert.match(await preview.nth(0).innerText(), /^1 仁参 · 21$/, "preview keeps dimmed numeric hints");
    assert.ok(Number(await preview.nth(0).evaluate((el) => getComputedStyle(el).opacity)) < 1);
    assert.equal(await current.nth(0).evaluate((el) => getComputedStyle(el).borderStyle), "solid");
    assert.equal(await current.nth(1).evaluate((el) => getComputedStyle(el).borderStyle), "dashed");
    const led = popup.locator(".v12-quick-capture-led");
    assert.equal(await led.innerText(), "●");
    assert.equal(await led.getAttribute("data-capture-enabled"), "true");
  });

  await test("逗号交接高亮并在末页留空；数字只选择当前高亮行、替换后一步撤销", async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await installProvider(page);
    await page.locator(".editor-content").click();
    await imeFallback(page, cdp, "renshen");
    const popup = page.locator(".v12-quick-suggestions");
    const current = popup.locator(".is-current-page .v12-quick-candidate");
    assert.equal((await popup.locator(".v12-quick-candidate").count()), 8, "only current and immediate next page rendered");
    await page.keyboard.press(",");
    await page.waitForTimeout(100);
    assert.deepEqual(await current.allInnerTexts(), ["1 仁参 · 21", "2 认神 · 44", "3 任神 · 44", "4 壬身 · 21"]);
    assert.match(await popup.locator(".is-next-page .v12-quick-candidate").nth(0).innerText(), /^1 人肾 · 24$/);
    const boxes = await popup.evaluate((el) => ({ popup: el.getBoundingClientRect().toJSON(), current: el.querySelector(".is-current-page").getBoundingClientRect().toJSON(), next: el.querySelector(".is-next-page").getBoundingClientRect().toJSON(), led: el.querySelector(".v12-quick-capture-led").getBoundingClientRect().toJSON() }));
    assert.ok(boxes.current.y > boxes.next.y, "highlight stays in place on the lower row");
    assert.ok(boxes.led.y >= boxes.current.y && boxes.led.y < boxes.current.y + boxes.current.height, "green capture LED moves with highlighted row");
    await page.keyboard.press(",");
    await page.waitForTimeout(100);
    assert.deepEqual(await current.allInnerTexts(), ["1 人肾 · 24", "2 壬参 · 21"]);
    assert.equal(await popup.locator(".is-next-page .v12-quick-candidate").count(), 0, "last page preview is blank");
    assert.equal(await popup.locator(".is-next-page").count(), 1, "blank preview keeps row height");
    await page.keyboard.press(",");
    await page.waitForTimeout(100);
    assert.match(await current.nth(0).innerText(), /^1 ★ 妊娠/);
    // Go to page 2 again and select with number 2: must select 认神 from highlighted row.
    await page.keyboard.press(",");
    await page.waitForTimeout(100);
    await page.keyboard.press("2");
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "认神");
    assert.deepEqual(await page.evaluate(() => window.__captured), [["renshen", "认神"]]);
    assert.equal(await popup.isVisible(), false);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen");
  });

  await test("Esc不捕获；捕获灯关闭后只替换不登记，偏好跨刷新保留", async (page, context) => {
    const cdp = await context.newCDPSession(page);
    await installProvider(page);
    await page.locator(".editor-content").click();
    await imeFallback(page, cdp, "renshen");
    const popup = page.locator(".v12-quick-suggestions");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    assert.equal(await popup.isVisible(), false);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen");
    assert.deepEqual(await page.evaluate(() => window.__captured), []);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(150);
    await page.locator(".editor-content").focus();
    await imeFallback(page, cdp, "renshen");
    const led = popup.locator(".v12-quick-capture-led");
    await led.click();
    assert.equal(await led.innerText(), "○");
    assert.equal(await led.getAttribute("data-capture-enabled"), "false");
    assert.equal(await popup.locator(".v12-quick-candidate").count(), 8, "turning capture off does not hide candidates");
    await page.keyboard.press("1");
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "妊娠");
    assert.deepEqual(await page.evaluate(() => window.__captured), [], "capture disabled means no learning call");
    assert.equal(await page.evaluate(() => localStorage.getItem("v12.quickCaptureEnabled")), "false");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(150);
    // Reload: the Webview preference survives; runtime text resets in the isolated harness.
    await page.reload({ waitUntil: "networkidle" });
    await installProvider(page);
    await page.locator(".editor-content").click();
    await imeFallback(page, cdp, "renshen");
    assert.equal(await page.locator(".v12-quick-capture-led").innerText(), "○", "capture-off preference survives reload");
    await page.locator(".v12-quick-capture-led").click();
    assert.equal(await page.locator(".v12-quick-capture-led").innerText(), "●");
  });

  await test("IME释放后只替换当前拉丁串区间，周围文字、光标和撤销均正确", async (page, context) => {
    const cdp = await context.newCDPSession(page);
    await installProvider(page);
    await page.evaluate(() => window.__stateFormalDev.ui.dispatch({ type: "adopt-text", text: "开头ABC末尾", start: 5, end: 5 }));
    await page.locator(".editor-content").focus();
    await imeFallback(page, cdp, "renshen");
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "开头ABCrenshen末尾");
    assert.equal(await page.locator(".v12-quick-suggestions").isVisible(), true);
    await page.keyboard.press("1");
    await page.waitForTimeout(220);
    const after = await page.evaluate(() => ({ text: window.__stateFormalDev.runtime.text, cursor: window.__stateFormalDev.runtime.cursor, captured: window.__captured }));
    assert.equal(after.text, "开头ABC妊娠末尾");
    assert.equal(after.cursor, "开头ABC妊娠".length);
    assert.deepEqual(after.captured, [["renshen", "妊娠"]]);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "开头ABCrenshen末尾");
  });

  await test("顶排保持单行与明确标签；普通模式语音禁用，高谬一键开/关，箭头只开配置并持久化", async (page) => {
    await installFakeQuickHost(page);
    await page.waitForTimeout(120);
    const toolbar = await page.evaluate(() => {
      const top = document.querySelector(".rl-top");
      const boxes = [...top.querySelectorAll("button, .seg")].filter((el) => el.getBoundingClientRect().width > 0 && !el.closest("button[disabled]") || el.matches("button[disabled]")).map((el) => el.getBoundingClientRect());
      return { ys: boxes.map((r) => Math.round(r.y + r.height / 2)), scrollWidth: top.scrollWidth, clientWidth: top.clientWidth };
    });
    assert.ok(Math.max(...toolbar.ys) - Math.min(...toolbar.ys) <= 1);
    assert.ok(toolbar.scrollWidth <= toolbar.clientWidth);
    const deleteBtn = page.locator(".v12-delete-unit-btn");
    assert.equal(await deleteBtn.innerText(), "⌫ 字符");
    assert.doesNotMatch(await deleteBtn.innerText(), /跟随/);
    assert.match(await deleteBtn.getAttribute("aria-label"), /Backspace：跟随字符/);
    await deleteBtn.click();
    await page.waitForTimeout(100);
    assert.match(await deleteBtn.innerText(), /^⌫ (字符|Token)·独立$/);
    assert.match(await page.locator(".v12-quick-menu-btn").innerText(), /快捷建议\s*2/);
    assert.equal(await page.locator(".v12-bubble-gateway-btn").innerText(), "↹ 气泡");
    const toggle = page.locator(".v12-voice-toggle-btn");
    const arrow = page.locator(".v12-voice-menu-btn");
    assert.equal(await toggle.isDisabled(), true);
    assert.equal(await arrow.isDisabled(), true);
    await page.evaluate(() => window.__stateFormalDev.ui.dispatch({ type: "set-error-mode", mode: "high" }));
    await page.waitForTimeout(120);
    assert.equal(await toggle.isEnabled(), true);
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    await toggle.click();
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.settings.voiceSuiteEnabled), true);
    assert.equal(await page.locator(".v12-voice-menu-pop").count(), 0, "main voice click never opens menu");
    await toggle.click();
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.settings.voiceSuiteEnabled), false);
    await toggle.click();
    await page.waitForTimeout(80);
    await arrow.click();
    const voicePop = page.locator(".v12-voice-menu-pop");
    await voicePop.waitFor({ state: "visible" });
    assert.match(await voicePop.innerText(), /已开启/);
    assert.equal(await voicePop.locator("[data-action='toggle-voice-suite']").count(), 0);
    await voicePop.locator("[data-action='set-voice-punctuation'][data-value='clear']").click();
    await page.locator(".v12-voice-menu-pop [data-action='set-voice-numbers'][data-value='chinese']").click();
    const saved = await page.evaluate(() => ({ runtime: window.__stateFormalDev.runtime.settings, storage: JSON.parse(localStorage.getItem("v12.voiceSuite")) }));
    assert.equal(saved.runtime.voicePunctuationMode, "clear");
    assert.equal(saved.runtime.voiceNumberMode, "chinese");
    assert.deepEqual(saved.storage, { enabled: true, punctuation: "clear", numbers: "chinese" });
    await page.keyboard.press("Escape");
    assert.equal(await voicePop.count(), 0);
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(() => window.__stateFormalDev.ui.dispatch({ type: "set-error-mode", mode: "high" }));
    await page.waitForTimeout(150);
    const restored = await page.evaluate(() => window.__stateFormalDev.runtime.settings);
    assert.equal(restored.voiceSuiteEnabled, true);
    assert.equal(restored.voicePunctuationMode, "clear");
    assert.equal(restored.voiceNumberMode, "chinese");
    assert.equal(await page.locator(".v12-voice-toggle-btn").getAttribute("aria-pressed"), "true");
  });

  await test("常驻Tab顺序固定且不含气泡；↹气泡层按别名、红文件夹、快捷气泡、青文件夹循环", async (page) => {
    await page.evaluate(() => {
      const d = window.__stateFormalDev;
      d.client.send({ type: "set-config", config: { replacements: ["_张三"], aliases: { _他: ["他", "她", "它"], _某: ["甲", "乙"] } } });
      d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 }, "alias:某": { row: 1, x: 50 } } });
      d.ui.quickEntries = [
        { id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 2, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 },
        { id: "q2", target: "璀璨", triggers: ["cuican"], origin: "manual", count: 0, enabled: true, row: 2, x: 20, createdAt: 1, updatedAt: 1 },
        { id: "q3", target: "旧词", triggers: ["jiuci"], origin: "auto", count: 1, enabled: false, row: 1, x: 0, createdAt: 1, updatedAt: 1 },
      ];
      d.client.moveQuickSuggestion = (id, p) => { window.__gw = window.__gw || []; window.__gw.push([id, p]); };
      d.client.restoreQuickSuggestion = (id) => { window.__restoredQuick = id; };
      d.ui.dispatch({ type: "set-error-mode", mode: "high" });
    });
    await page.waitForTimeout(750);
    const active = () => page.evaluate(() => { const a = document.activeElement; return { cls: a?.className ?? "", action: a?.getAttribute("data-action"), layer: a?.getAttribute("data-layer-key"), text: a?.textContent?.trim().replace(/\s+/g, " ").slice(0, 50) }; });
    await page.locator(".editor-content").click();
    const ambient = [];
    for (let i = 0; i < 10; i++) { await page.keyboard.press("Tab"); await page.waitForTimeout(25); ambient.push(await active()); }
    assert.deepEqual(ambient.map((item) => item.action), ["set-edit-mode", "set-error-mode", "open-replace-panel", "cycle-backspace", "toggle-quick-menu", "toggle-voice-suite", "enter-bubble-layer", "set-layout", "help", "enter"]);
    assert.ok(ambient.every((item) => item.layer === null));
    assert.ok(ambient.every((item) => !/v12-bubble(?:\s|$)|v12-folder|v12-dormant/.test(item.cls)));
    await page.locator(".v12-bubble-gateway-btn").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    const first = await active();
    assert.match(first.cls, /v12-bubble is-alias/);
    assert.equal(first.text, "他");
    assert.match(first.layer, /^ordinary:alias:/);
    const ring = [first.layer];
    for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); await page.waitForTimeout(35); ring.push((await active()).layer); }
    assert.equal(ring[6], first.layer, "wraps to first target");
    assert.match(ring[1], /^ordinary:alias:/);
    assert.equal(ring[2], "folder:ordinary");
    assert.equal(ring[3], "quick:q1");
    assert.equal(ring[4], "quick:q2");
    assert.equal(ring[5], "folder:quick");
    assert.equal(await page.locator(".v12-layer-alias-settings").count(), 0);
    assert.equal(await page.locator(".v12-bubble-gateway-btn").getAttribute("aria-expanded"), "true");
    // Quick bubble Enter cycles row through host bridge.
    await page.locator(".v12-quick-bubble[data-layer-key='quick:q2']").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(80);
    assert.deepEqual(await page.evaluate(() => window.__gw), [["q2", { row: 0, x: 20 }]]);
    // Quick folder Enter opens drawer and focuses its dormant item; Escape closes drawer to folder.
    await page.locator(".v12-folder-toggle[data-layer-key='folder:quick']").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(180);
    let focus = await active();
    assert.match(focus.cls, /^v12-dormant-item(?:\s|$)/);
    assert.equal(focus.layer, "drawer:quick:q3");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.__restoredQuick), "q3");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(140);
    assert.equal((await active()).layer, "folder:quick");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(140);
    assert.equal((await active()).cls, "v12-bubble-gateway-btn");
    assert.equal(await page.locator(".v12-bubble-gateway-btn").getAttribute("aria-expanded"), "false");
  });

  await test("别名气泡直接调整默认词；F2设置可选已有候选、Tab受控、Esc逐级返回", async (page) => {
    await page.evaluate(() => {
      const d = window.__stateFormalDev;
      d.client.send({ type: "set-config", config: { aliases: { _他: ["他", "她", "它"] } } });
      d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 } } });
    });
    await page.waitForTimeout(650);
    const info = () => page.evaluate(() => { const a = document.activeElement; return { cls: a?.className ?? "", action: a?.getAttribute("data-action"), layer: a?.getAttribute("data-layer-key"), text: a?.textContent?.trim().replace(/\s+/g, " ") }; });
    await page.locator(".v12-bubble-gateway-btn").focus();
    await page.keyboard.press("Enter");
    assert.equal((await info()).text, "他");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(220);
    assert.equal((await info()).text, "她");
    assert.match((await info()).layer, /^ordinary:alias:/);
    await page.keyboard.press("F2");
    await page.waitForTimeout(180);
    assert.equal((await info()).action, "alias-editor-default");
    const editor = page.locator(".v12-alias-editor");
    assert.equal(await editor.locator("[data-action='alias-editor-default']").count(), 3);
    assert.equal(await editor.locator("[data-action='alias-editor-default'][aria-pressed='true']").getAttribute("data-target"), "她");
    await editor.locator("[data-action='alias-editor-default'][data-target='它']").click();
    await page.waitForTimeout(200);
    const saved = await page.evaluate(() => window.__stateFormalDev.runtime.getAliasItems().find((item) => item.targets.includes("他"))?.defaultTarget);
    assert.equal(saved, "它");
    assert.equal(await editor.locator("[data-action='alias-editor-default'][aria-pressed='true']").getAttribute("data-target"), "它");
    const trapped = [];
    for (let i = 0; i < 7; i++) { await page.keyboard.press("Tab"); trapped.push((await info()).action); }
    assert.ok(trapped.every((a) => ["alias-editor-default", "alias-editor-group", "close-alias-editor"].includes(a)));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);
    assert.match((await info()).layer, /^ordinary:alias:/);
    assert.equal((await info()).text, "它");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(140);
    assert.equal((await info()).cls, "v12-bubble-gateway-btn");
  });

  await test("普通锚点真实恢复：红文件夹键盘展开、Enter启用并回三行面板，不被快捷气泡遮挡", async (page) => {
    await page.evaluate(() => {
      const d = window.__stateFormalDev;
      d.client.send({ type: "set-config", config: { replacements: ["_张三", "_张叁"], aliases: { _他: ["他", "她", "它"] } } });
      d.client.send({ type: "set-bubble-layout", layout: { "normal:张叁": { row: 2, x: 100, color: "#e8c84b" }, "alias:他": { row: 0, x: 10 } } });
      d.client.send({ type: "set-bubble-entry-enabled", identity: "normal:张叁", enabled: false });
      d.ui.quickEntries = [{ id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 1, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 }];
      d.ui.renderFunctionPane(d.ui.currentView);
    });
    await page.waitForTimeout(700);
    const state = await page.evaluate(() => ({ managed: window.__stateFormalDev.ui.currentView.state.managedActivation, dormant: window.__stateFormalDev.runtime.getBubbleEntries().filter((entry) => !entry.enabled).map((entry) => entry.identity) }));
    assert.equal(state.managed, true);
    assert.ok(state.dormant.includes("normal:张叁"));
    assert.equal(await page.locator("[data-bubble-folder] .badge").innerText(), "1");
    const divider = await page.evaluate(() => { const p = document.querySelector(".v12-bubble-panel").getBoundingClientRect(); const d = document.querySelector(".v12-bubble-divider").getBoundingClientRect(); const c = getComputedStyle(document.querySelector(".v12-bubble-divider")); return { delta: d.y - p.y, h: d.height, color: c.backgroundColor, topBorder: getComputedStyle(document.querySelector(".rl-top")).borderBottom }; });
    assert.equal(divider.delta, 43);
    assert.equal(divider.h, 1);
    assert.equal(divider.color, "rgb(224, 87, 87)");
    assert.match(divider.topBorder, /^1px solid/);
    const geometry = await page.evaluate(() => {
      const rect = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
      return { quick: [...document.querySelectorAll(".v12-quick-bubble")].map((e) => ({ ...rect(`.v12-quick-bubble`), x: e.getBoundingClientRect().x })), ordinary: [...document.querySelectorAll(".v12-bubble-panel > .v12-bubble")].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, text: e.textContent }; }) };
    });
    for (const q of geometry.quick) for (const o of geometry.ordinary) assert.ok(q.x + q.w <= o.x || o.x + o.w <= q.x || q.y + q.h <= o.y || o.y + o.h <= q.y, "quick/ordinary bubbles must not overlap");
    await page.locator(".v12-bubble-gateway-btn").focus();
    await page.keyboard.press("Enter");
    await page.locator(".v12-folder-toggle[data-layer-key='folder:ordinary']").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    let focus = await page.evaluate(() => ({ cls: document.activeElement?.className ?? "", layer: document.activeElement?.getAttribute("data-layer-key"), text: document.activeElement?.textContent?.trim() }));
    assert.match(focus.cls, /^v12-dormant-item(?:\s|$)/);
    assert.equal(focus.layer, "drawer:ordinary:normal:张叁");
    assert.match(focus.text, /张叁/);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    const restored = await page.evaluate(() => window.__stateFormalDev.runtime.getBubbleEntries().find((entry) => entry.identity === "normal:张叁"));
    assert.equal(restored?.enabled, true, "Enter on dormant ordinary anchor restores it into row 2");
    assert.equal(await page.locator(".v12-bubble-panel > .v12-bubble", { hasText: "张叁" }).count(), 1);
    focus = await page.evaluate(() => ({ cls: document.activeElement?.className ?? "", layer: document.activeElement?.getAttribute("data-layer-key") }));
    assert.equal(focus.cls, "v12-folder-toggle");
    assert.equal(focus.layer, "folder:ordinary");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-layer-key")), "folder:ordinary");
  });

  await test("快捷建议管理：右键停用进入青色文件夹、颜色帽/菜单恢复、左键循环行位，底部无停用灰气泡", async (page) => {
    await page.evaluate(() => {
      const d = window.__stateFormalDev;
      d.client.send({ type: "set-config", config: { replacements: ["_张三", "_张叁"], aliases: { _他: ["他", "她", "它"] } } });
      d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 } } });
    });
    await installFakeQuickHost(page);
    await page.waitForTimeout(650);
    const quick = () => page.evaluate(() => ({ entries: window.__stateFormalDev.ui.quickEntries.map((e) => ({ id: e.id, enabled: e.enabled, row: e.row })), calls: window.__gatewayCalls }));
    assert.equal(await page.locator(".v12-quick-restore").count(), 0);
    assert.equal(await page.locator(".v12-quick-bubble").count(), 2);
    assert.equal(await page.locator("[data-quick-folder] .badge").innerText(), "1");
    const before = await quick();
    await page.locator(".v12-quick-bubble[data-quick-suggestion='q-captured']").click({ button: "right" });
    await page.waitForTimeout(150);
    let q = await quick();
    assert.deepEqual(q.calls.at(-1), { type: "trash", id: "q-captured" });
    assert.equal(q.entries.find((e) => e.id === "q-captured").enabled, false);
    assert.equal(await page.locator(".v12-quick-bubble").count(), 1);
    assert.equal(await page.locator("[data-quick-folder] .badge").innerText(), "2");
    assert.equal(await page.locator(".v12-quick-restore").count(), 0, "dormant quick entries never appear as bottom pills");
    // Multiple dormant items stack as colour caps; use the folder drawer to pick an underlying one.
    await page.locator(".v12-quick-folder .v12-folder-toggle").click({ position: { x: 22, y: 27 } });
    const quickDrawer = page.locator(".v12-quick-folder-drawer");
    await quickDrawer.waitFor({ state: "visible" });
    await quickDrawer.locator("button[data-quick='q-captured']").click();
    await page.waitForTimeout(140);
    q = await quick();
    assert.deepEqual(q.calls.at(-1), { type: "restore", id: "q-captured" });
    assert.equal(q.entries.find((e) => e.id === "q-captured").enabled, true);
    assert.equal(await page.locator(".v12-quick-bubble").count(), 2);
    assert.match(await page.locator(".v12-quick-folder-drawer").innerText(), /旧词/, "other dormant quick item remains restorable");
    await page.locator(".v12-quick-folder-drawer [data-action='close-quick-folder']").click();
    // Left click cycles row and keeps original x/color.
    await page.locator(".v12-quick-bubble[data-quick-suggestion='q-captured']").click();
    await page.waitForTimeout(150);
    q = await quick();
    assert.deepEqual(q.calls.at(-1), { type: "move", id: "q-captured", placement: { row: 1, x: 0, color: "#55c6c0" } });
    assert.equal(q.entries.find((e) => e.id === "q-captured").row, 1);
    assert.equal(await page.locator(".v12-quick-bubble[data-quick-suggestion='q-captured']").getAttribute("data-row"), "1");
    // Top management popover uses real entries and can restore the disabled entry.
    const runtimeBefore = await page.evaluate(() => ({ text: window.__stateFormalDev.runtime.text, cursor: window.__stateFormalDev.runtime.cursor }));
    await page.locator(".v12-quick-menu-btn").click();
    const pop = page.locator(".v12-quick-menu-pop");
    await pop.waitFor({ state: "visible" });
    assert.match(await pop.innerText(), /旧词/);
    assert.equal(await pop.locator("[data-action='quick-menu-restore']").count(), 1);
    await pop.locator("[data-action='quick-menu-restore'][data-id='q-sleep']").click();
    await page.waitForTimeout(180);
    q = await quick();
    assert.equal(q.entries.find((e) => e.id === "q-sleep").enabled, true);
    assert.notEqual(await page.locator(".v12-quick-menu-pop").count(), 0, "menu remains open while managing");
    const runtimeAfter = await page.evaluate(() => ({ text: window.__stateFormalDev.runtime.text, cursor: window.__stateFormalDev.runtime.cursor }));
    assert.deepEqual(runtimeAfter, runtimeBefore, "bubble management never edits manuscript text");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".v12-quick-menu-pop").count(), 0);
    assert.equal(before.calls.length, 0);
  });

  await test("简洁新手隐藏进阶气泡与快捷键托盘，但保留带文字候选说明；切回进阶恢复完整显示", async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await installProvider(page);
    await installFakeQuickHost(page);
    await page.evaluate(() => window.__stateFormalDev.ui.setLayout("novice"));
    await page.waitForTimeout(150);
    for (const selector of [".v12-ext-controls", ".v12-quick-menu-btn", ".v12-voice-split", ".v12-bubble-gateway-btn", ".v12-shortcut-tray", ".v12-quick-lane", "[data-quick-folder]", ".v12-quick-suggestions:visible"]) assert.equal(await page.locator(selector).count(), 0, `simple novice must hide ${selector}`);
    await page.locator(".editor-content").click();
    await imeFallback(page, cdp, "renshen");
    assert.deepEqual(await page.evaluate(() => window.__queried), ["renshen"], "simple novice exposes IME-style descriptive candidates");
    assert.equal(await page.locator(".v12-quick-suggestions").isVisible(), true);
    assert.match(await page.locator(".v12-novice-candidate-guide").innerText(), /候选词 · 拼音 renshen/);
    assert.match(await page.locator(".v12-novice-candidate-help").innerText(), /按数字1–4选择/);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen", "typing itself still works in novice");
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.__stateFormalDev.ui.setLayout("advanced"));
    await page.waitForTimeout(160);
    assert.equal(await page.locator(".v12-bubble-gateway-btn").count(), 1);
    assert.equal(await page.locator(".v12-voice-split").count(), 1);
    assert.equal(await page.locator(".v12-quick-bubble").count(), 2);
  });

  await test("文字工作者使用宏与替换：Ctrl+5颜文字、候选面板仍按原Tab路径可用", async (page) => {
    await page.evaluate(() => {
      const d = window.__stateFormalDev;
      d.client.send({ type: "set-config", config: { replacements: ["_张三", "_张叁"], aliases: { _他: ["他", "她", "它"] } } });
    });
    await page.waitForTimeout(500);
    await page.locator(".editor-content").click();
    await page.keyboard.type("张叁");
    await page.waitForTimeout(180);
    await page.keyboard.press("Control+5");
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "张叁(๑•̀ㅂ•́)و✧");
    // Clear and exercise the original replacement focus route: edit mode → error mode → replace → candidates.
    await page.evaluate(() => window.__stateFormalDev.ui.dispatch({ type: "adopt-text", text: "他", start: 1, end: 1 }));
    await page.locator(".editor-content").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-action")), "open-replace-panel");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-action")), "choose-candidate");
    const choices = await page.locator(".cand-pane .cand").allInnerTexts();
    assert.ok(choices.length >= 2 && choices.some((t) => t.includes("她")));
    // Escape returns to editor without changing text; macro insertion undo is still one step.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("editor-content")), true);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "他");
  });

  console.log(`\n${passed.length} final user scenarios passed.`);
} finally {
  await browser.close();
}
