import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1214, height: 300 } });
  const state = () => page.evaluate(() => {
    const runtime = window.__stateFormalDev.runtime;
    return { text: runtime.text, cursor: runtime.cursor, matches: runtime.matches.map((m) => m.text), focus: runtime.focusMatchId, error: window.__stateFormalDev.lastError };
  });
  await page.goto(process.env.V12_HOTKEYS_URL ?? "http://127.0.0.1:5173/formal.html?ui=v12&layout=advanced", { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const client = window.__stateFormalDev.client;
    client.send({ type: "set-config", config: { replacements: ["张三"], aliases: { 李四: ["李四", "李肆"] } } });
    client.send({ type: "set-bubble-layout", layout: { "normal:张三": { row: 1, x: 95 }, "alias:李四": { row: 0, x: 185 } } });
  });
  await page.waitForTimeout(300);
  await page.locator(".editor-content").click();
  await page.keyboard.type("张叁李肆");
  await page.waitForTimeout(350);
  let value = await state();
  assert.equal(value.text, "张叁李肆");
  assert.equal(value.focus, "li,si:2-4");
  assert.equal(value.error, null);

  await page.keyboard.press("Control+2");
  await page.waitForTimeout(200);
  value = await state();
  assert.equal(value.text, "张叁李肆", "missing second visible candidate is a no-op");
  await page.keyboard.press("Control+1");
  await page.waitForTimeout(350);
  value = await state();
  assert.equal(value.text, "张叁李四", "Ctrl+1 applies candidate 1 to the focused replacement entry, even while another match exists");
  assert.equal(value.error, null);

  await page.keyboard.press("Control+4");
  await page.waitForTimeout(350);
  value = await state();
  assert.equal(value.text, "张叁李四", "Ctrl+4 removes a replacement entry without editing text");
  assert.deepEqual(value.matches, []);
  assert.equal(value.focus, null);
  await page.keyboard.press("Control+4");
  await page.waitForTimeout(100);
  assert.equal((await state()).text, "张叁李四", "Ctrl+4 with no focused entry is a no-op");

  await page.keyboard.press("Control+5");
  await page.waitForTimeout(250);
  value = await state();
  assert.equal(value.text, "张叁李四(๑•̀ㅂ•́)و✧");
  assert.equal(value.cursor, 14);

  await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "A\nB\tC", "6": "￥A", "7": "", "-": "minus", "=": "eq" } }));
  await page.waitForTimeout(200);
  for (const key of ["Control+6", "Control+7", "Control+-", "Control+="]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
  value = await state();
  assert.equal(value.text, "张叁李四(๑•̀ㅂ•́)و✧￥Aminuseq");
  assert.equal(value.error, null);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(250);
  value = await state();
  assert.equal(value.text, "张叁李四(๑•̀ㅂ•́)و✧￥Aminus", "the last macro is one undo step");

  await page.keyboard.press("Control+5");
  await page.waitForTimeout(250);
  value = await state();
  assert.equal(value.text, "张叁李四(๑•̀ㅂ•́)و✧￥AminusA\nB\tC");
  assert.equal(value.error, null, "newline/Tab from JSON are ordinary characters, not key commands");
  await page.keyboard.type("12");
  await page.waitForTimeout(150);
  assert.ok((await state()).text.endsWith("12"), "plain digits remain ordinary input");
  console.log("quick hotkeys E2E: 22 checks passed");
} finally {
  await browser.close();
}
