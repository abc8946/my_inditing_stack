import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.V12_VOICE_URL ?? "http://127.0.0.1:5173/formal.html?ui=v12&layout=advanced";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  async function fresh(settings) {
    const page = await browser.newPage({ viewport: { width: 1214, height: 300 } });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate((s) => {
      const runtime = window.__stateFormalDev.runtime;
      runtime.setErrorMode("high");
      runtime.setVoiceSuite({ enabled: true, punctuation: s.punctuation, numbers: s.numbers });
    }, settings);
    await page.locator(".editor-content").click();
    return page;
  }
  const state = (page) => page.evaluate(() => {
    const r = window.__stateFormalDev.runtime;
    return { text: r.text, cursor: r.cursor, selectionAnchor: r.selectionAnchor, lifecycle: r.activeFence?.lifecycle ?? null, error: window.__stateFormalDev.lastError };
  });

  // keep punctuation / convert numbers only at closure; then ordinary arrow+Backspace works.
  const keep = await fresh({ punctuation: "keep", numbers: "chinese" });
  await keep.keyboard.type("第12章，摄氏3.14度。");
  await keep.waitForTimeout(250);
  let value = await state(keep);
  assert.ok(value.text.includes("第12章，摄氏3.14度。"), "raw H2 keeps original Arabic digits and punctuation");
  assert.equal(value.lifecycle, "open");
  await keep.keyboard.press("Space");
  await keep.waitForTimeout(250);
  value = await state(keep);
  assert.equal(value.text, "第十二章，摄氏三点一四度。");
  assert.equal(value.lifecycle, "window");
  assert.equal(value.cursor, 0, "first Space opens H3 at window left edge");
  assert.equal(value.selectionAnchor, null);
  assert.equal(value.error, null);
  await keep.keyboard.press("ArrowRight");
  await keep.waitForTimeout(120);
  const afterArrow = await state(keep);
  assert.ok(afterArrow.cursor > value.cursor, "ordinary ArrowRight moves from window start");
  await keep.keyboard.press("Backspace");
  await keep.waitForTimeout(160);
  assert.ok((await state(keep)).text.length < value.text.length, "ordinary Backspace deletes in review window");
  await keep.keyboard.press("Space");
  await keep.waitForTimeout(250);
  assert.equal((await state(keep)).lifecycle, null, "later Space retains standard H3 settlement");
  await keep.close();

  // clear mode: closure removes selected pause punctuation, protects dot and numeric separators.
  const clear = await fresh({ punctuation: "clear", numbers: "chinese" });
  await clear.keyboard.type("他花了3.14元，买了30%！8:30、好；结束：");
  await clear.waitForTimeout(250);
  await clear.keyboard.press("Space");
  await clear.waitForTimeout(300);
  value = await state(clear);
  assert.equal(value.text, "他花了三点一四元买了百分之三十8:30好结束");
  assert.equal(value.lifecycle, "window");
  assert.equal(value.cursor, 0);
  assert.equal(value.error, null);
  await clear.keyboard.press("Control+z");
  await clear.waitForTimeout(350);
  value = await state(clear);
  assert.ok(value.text.includes("3.14元，买了30%！8:30、好；结束："), "one undo restores original punctuation/digits");
  assert.equal(value.lifecycle, "open", "undo returns to H2 open period");
  await clear.close();

  // M directive is expanded only on out-stack, remains raw editable in stack, and keeps digits in arguments untouched.
  const m = await browser.newPage({ viewport: { width: 1214, height: 300 } });
  await m.goto(url, { waitUntil: "networkidle" });
  await m.evaluate(() => {
    window.__stateFormalDev.runtime.setErrorMode("normal");
    window.__stateFormalDev.runtime.setVoiceSuite({ enabled: true, punctuation: "clear", numbers: "chinese" });
    window.__stateFormalDev.client.send({ type: "adopt-text", text: "甲￥M@100元@乙¥M@妊娠@丙", start: 14, end: 14 });
  });
  await m.waitForTimeout(250);
  let raw = await m.evaluate(() => window.__stateFormalDev.runtime.text);
  assert.equal(raw, "甲￥M@100元@乙¥M@妊娠@丙");
  const commit = await m.evaluate(() => {
    const r = window.__stateFormalDev.runtime;
    const c = r.commitFrame();
    return c ? { text: c.text, insertedText: c.insertedText, directives: c.directives } : null;
  });
  assert.equal(commit.text, "甲100元乙妊娠丙");
  assert.deepEqual(commit.directives.map((d) => [d.kind, d.target, d.start]), [["suggest", "100元", 1], ["suggest", "妊娠", 6]]);
  await m.close();
  console.log("voice kernel E2E: passed");
} finally {
  await browser.close();
}
