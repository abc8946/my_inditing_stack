import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.V12_GATEWAY_URL ?? "http://127.0.0.1:5173/formal.html?ui=v12&layout=advanced";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1214, height: 300 } });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const d = window.__stateFormalDev;
    const c = d.client;
    c.send({ type: "set-config", config: { replacements: ["_张三"], aliases: { _他: ["他", "她", "它"], _某: ["甲", "乙"] } } });
    c.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 }, "alias:某": { row: 1, x: 50 } } });
    d.ui.quickEntries = [
      { id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 2, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 },
      { id: "q2", target: "旧词", triggers: ["x"], origin: "manual", count: 0, enabled: false, row: 1, x: 0, createdAt: 1, updatedAt: 1 },
    ];
    c.moveQuickSuggestion = (id, placement) => { window.__gatewayMove = [id, placement]; };
    c.restoreQuickSuggestion = (id) => { window.__gatewayRestore = id; };
    d.ui.dispatch({ type: "set-error-mode", mode: "high" });
  });
  await page.waitForTimeout(750);
  const info = () => page.evaluate(() => {
    const a = document.activeElement;
    return { tag: a?.tagName, cls: a?.className ?? "", action: a?.getAttribute("data-action"), layer: a?.getAttribute("data-layer-key"), text: a?.textContent?.trim().replace(/\s+/g, " ").slice(0, 40) };
  });

  // Ambient order is stable, restored to the original first three, and excludes bubbles/caps/items.
  await page.locator(".editor-content").click();
  const ambient = [];
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(35);
    ambient.push(await page.evaluate(() => ({ action: document.activeElement?.getAttribute("data-action"), layer: document.activeElement?.getAttribute("data-layer-key"), cls: document.activeElement?.className ?? "" })));
  }
  assert.deepEqual(ambient.map((item) => item.action), ["set-edit-mode", "set-error-mode", "open-replace-panel", "cycle-backspace", "toggle-quick-menu", "toggle-voice-suite", "enter-bubble-layer", "set-layout", "help", "enter"]);
  assert.ok(ambient.every((item) => item.layer === null), "ambient Tab never lands on bubbles, caps or folder items");
  assert.ok(ambient.every((item) => !/v12-bubble(?:\s|$)|v12-folder|v12-dormant/.test(item.cls)));

  // Enter on gateway only hands focus to first enabled ordinary alias bubble.
  await page.locator(".v12-bubble-gateway-btn").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(80);
  const entered = await info();
  assert.match(entered.cls, /\bv12-bubble is-alias\b/);
  assert.match(entered.layer, /^ordinary:alias:/);
  assert.equal(await page.locator(".v12-bubble-gateway-btn").getAttribute("aria-expanded"), "true");
  await page.screenshot({ path: "artifacts/quick-suggestion-ui-v10-keyboard-layer.png" });

  const ring = [entered.layer];
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(35);
    ring.push((await info()).layer);
  }
  assert.match(ring[1], /^ordinary:alias:/);
  assert.deepEqual(ring.slice(2), ["folder:ordinary", "quick:q1", "folder:quick", entered.layer]);
  assert.equal(await page.locator(".v12-layer-alias-settings").count(), 0, "no standalone alias management node in the layer");
  assert.equal(ring[5], entered.layer, "Tab wraps inside the deliberate layer only");

  // Enter on alias cycles its default word and preserves focus on same bubble.
  const beforeAlias = await info();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(220);
  const cycled = await info();
  assert.equal(cycled.layer, beforeAlias.layer);
  assert.notEqual(cycled.text, beforeAlias.text);
  const aliasInfo = () => page.evaluate(() => window.__stateFormalDev.runtime.getAliasItems().map((item) => ({ key: item.key, targets: item.targets, defaultTarget: item.defaultTarget })));
  assert.ok((await aliasInfo()).some((item) => item.targets.includes(beforeAlias.text) && item.defaultTarget === cycled.text));

  // F2 enters direct alias settings; selecting an existing candidate explicitly saves it as default.
  await page.keyboard.press("F2");
  await page.waitForTimeout(180);
  const editorFocus = await info();
  assert.equal(editorFocus.action, "alias-editor-default");
  const editor = page.locator(".v12-alias-editor");
  assert.equal(await editor.locator("[data-action='alias-editor-default']").count(), 3);
  assert.equal(await editor.locator("[data-action='alias-editor-default'][aria-pressed='true']").count(), 1);
  await editor.locator("[data-action='alias-editor-default'][data-target='它']").click();
  await page.waitForTimeout(220);
  assert.equal((await aliasInfo()).find((item) => item.targets.includes(beforeAlias.text))?.defaultTarget, "它");
  assert.equal(await editor.locator("[data-action='alias-editor-default'][data-target='它']").getAttribute("aria-pressed"), "true", "editor rerenders saved default");
  // Editor traps Tab; Esc returns to originating alias bubble; second Esc returns to gateway.
  const editorActions = [];
  for (let i = 0; i < 7; i++) { await page.keyboard.press("Tab"); editorActions.push((await info()).action); }
  assert.ok(editorActions.every((action) => action === "alias-editor-default" || action === "alias-editor-group" || action === "close-alias-editor"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  assert.equal((await info()).layer, beforeAlias.layer);
  assert.equal((await info()).text, "它");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  assert.equal((await info()).cls, "v12-bubble-gateway-btn");
  await page.keyboard.press("Tab");
  assert.equal((await info()).action, "set-layout", "after leaving layer next ambient stop is newbie layout");

  // Re-enter explicitly and exercise quick-suggestion bubble activation and folder drawer.
  await page.locator(".v12-bubble-gateway-btn").focus();
  await page.keyboard.press("Enter");
  await page.locator(".v12-quick-bubble[data-layer-key='quick:q1']").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(80);
  assert.deepEqual(await page.evaluate(() => window.__gatewayMove), ["q1", { row: 1, x: 0 }], "Enter on quick bubble matches click row cycling");
  await page.locator(".v12-folder-toggle[data-layer-key='folder:quick']").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(180);
  const drawerFocus = await info();
  assert.equal(drawerFocus.cls, "v12-dormant-item");
  assert.equal(drawerFocus.layer, "drawer:quick:q2");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.__gatewayRestore), "q2", "Enter on dormant item restores it through host bridge");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  assert.equal((await info()).layer, "folder:quick", "Esc closes drawer and returns to its folder node");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  assert.equal((await info()).cls, "v12-bubble-gateway-btn");
  console.log("keyboard gateway E2E: passed");
  await page.close();
} finally { await browser.close(); }
