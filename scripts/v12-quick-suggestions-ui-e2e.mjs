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
        { kind: "captured", target: "妊娠", entry: { id: "a", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 2, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 } },
        { kind: "lexicon", target: "人参", entry: { text: "人参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 10 } },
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
  const buttons = popup.locator("button[data-quick-target]");
  assert.equal(await buttons.count(), 2);
  assert.match(await buttons.nth(0).innerText(), /^★ 妊娠/);
  assert.match(await buttons.nth(1).innerText(), /^人参/);
  await buttons.nth(0).click();
  await page.waitForTimeout(250);
  const after = await page.evaluate(() => ({ text: window.__stateFormalDev.runtime.text, cursor: window.__stateFormalDev.runtime.cursor, capture: window.__qsCapture }));
  assert.equal(after.text, "妊娠");
  assert.equal(after.cursor, 2);
  assert.deepEqual(after.capture, ["renshen", "妊娠"]);
  assert.equal(await popup.isVisible(), false);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "renshen", "one undo restores released Latin string");
  console.log("quick suggestion UI E2E: passed");
  await context.close();
} finally { await browser.close(); }
