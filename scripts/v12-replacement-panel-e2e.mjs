import { chromium } from "playwright-core";

/** Regression: replacement panel includes ordinary anchors and always has A/B/C rows. Run after `pnpm dev`. */
const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ channel: "msedge", headless: true });
let passed = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
}
try {
  for (const layout of ["advanced", "novice"]) {
    const page = await browser.newPage({ viewport: { width: 1214, height: 300 } });
    await page.goto(`${base}/formal.html?ui=v12&layout=${layout}`, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      const client = window.__stateFormalDev.client;
      // Use the same active managed entries as the actual workspace config.
      client.send({ type: "set-config", config: { replacements: ["张三"], aliases: { 李四: ["李四", "李肆"] } } });
      client.send({ type: "set-bubble-layout", layout: { "normal:张三": { row: 1, x: 95 }, "alias:李四": { row: 0, x: 185 } } });
    });
    await page.waitForTimeout(300);
    await page.locator(".editor-content").click();
    await page.keyboard.type("张叁李四");
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => ({
        text: window.__stateFormalDev.runtime.text,
        mode: window.__stateFormalDev.runtime.settings.errorMode,
        matches: window.__stateFormalDev.runtime.matches.map((m) => [m.text, m.item.kind, [...m.item.targets]]),
        rows: [...document.querySelectorAll(".cand-table tbody tr")].map((r) => ({
          slot: r.querySelector(".slot")?.textContent?.trim(),
          words: [...r.querySelectorAll(".cand .word")].map((x) => x.textContent?.trim()),
        })),
        height: Math.round(document.querySelector(".cand-pane").getBoundingClientRect().height),
        oldEmpty: document.querySelectorAll(".cand-empty").length,
      }));
    let s = await read();
    assert(JSON.stringify(s.matches) === JSON.stringify([["张叁", "normal", ["张三"]], ["李四", "alias", ["李四", "李肆"]]]), `${layout}: 张叁 must match ordinary anchor 张三`);
    assert(s.rows.length === 3 && JSON.stringify(s.rows.map((r) => r.slot)) === '["A","B","C"]', `${layout}: fixed three rows`);
    assert(JSON.stringify(s.rows[0].words) === '["李肆"]' && JSON.stringify(s.rows[1].words) === '["张三"]' && s.rows[2].words.length === 0, `${layout}: anchor candidate 张三 must be visible beside alias candidates`);
    assert(s.oldEmpty === 0, `${layout}: no obsolete empty placeholder when the three-row table is present`);
    // Choosing the ordinary-anchor candidate actually replaces 张叁 with 张三.
    await page.locator(".cand", { hasText: "张三" }).click();
    await page.waitForTimeout(250);
    s = await read();
    assert(s.text === "张三李四", `${layout}: clicking 张三 fixes the homophone`);
    const heightAfter = s.height;
    // The table shape and height stay stable in ordinary / high-miss modes.
    await page.keyboard.press("F3");
    await page.waitForTimeout(300);
    s = await read();
    assert(s.mode === "high" && s.rows.length === 3 && s.height === heightAfter, `${layout}: three rows and height remain stable in high-miss mode`);
    await page.close();
  }
  console.log(`V12 replacement panel E2E passed: three fixed rows, normal anchors recognized, candidate click verified (${passed} assertions)`);
} finally {
  await browser.close();
}
