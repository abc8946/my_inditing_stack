import { chromium } from "playwright-core";

/** Red-folder recovery UI: drag in to disable, click caps/drawer items or drag out to restore. */
const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ channel: "msedge", headless: true });
let checks = 0;
function assert(ok, message) {
  if (!ok) throw new Error(message);
  checks += 1;
}
const wait = (ms = 280) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1214, height: 300 } });
  await page.goto(`${base}/formal.html?ui=v12&layout=advanced`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const c = window.__stateFormalDev.client;
    c.send({ type: "set-config", config: { replacements: ["张三"], aliases: { 李四: ["李四", "李肆"] } } });
    c.send({ type: "set-bubble-layout", layout: { "normal:张三": { row: 1, x: 95 }, "alias:李四": { row: 0, x: 185 } } });
  });
  await wait(400);
  const read = () => page.evaluate(() => ({
    active: [...document.querySelectorAll(".v12-bubble")].map((x) => x.textContent.trim()),
    caps: [...document.querySelectorAll(".v12-folder-cap")],
    capCount: document.querySelectorAll(".v12-folder-cap").length,
    badge: document.querySelector(".v12-folder .badge")?.textContent,
    drawer: !!document.querySelector(".v12-folder-drawer"),
    items: [...document.querySelectorAll(".v12-dormant-item")].map((x) => x.textContent.trim()),
    trash: !!document.querySelector("[data-bubble-trash]"),
    checkboxes: document.querySelectorAll(".v12-bubble input[type=checkbox], .v12-folder input[type=checkbox]").length,
    layout: { ...window.__stateFormalDev.runtime.settings.bubbleLayout },
    error: window.__stateFormalDev.lastError,
  }));
  let s = await read();
  assert(JSON.stringify(s.active) === '["张三","李四"]' && s.capCount === 0, "two active bubbles, empty red folder");
  assert(!s.trash && s.checkboxes === 0, "trash replaced by folder; no enabled checkbox on active bubbles");
  // Drag active 张三 into the red folder: disabled, preserved as a colored cap.
  let bubble = await page.locator(".v12-bubble", { hasText: "张三" }).boundingBox();
  let folder = await page.locator("[data-bubble-folder]").boundingBox();
  await page.mouse.move(bubble.x + bubble.width / 2, bubble.y + bubble.height / 2);
  await page.mouse.down();
  await page.mouse.move(folder.x + folder.width / 2, folder.y + folder.height / 2, { steps: 12 });
  await wait(120);
  await page.mouse.up();
  await wait(450);
  s = await read();
  assert(JSON.stringify(s.active) === '["李四"]' && s.capCount === 1 && s.badge === "1", "drag into folder disables and keeps colored cap");
  // Click the cap directly: restores without opening the drawer.
  await page.locator(".v12-folder-cap").click({ force: true });
  await wait(350);
  s = await read();
  assert(JSON.stringify(s.active) === '["张三","李四"]' && s.capCount === 0 && !s.drawer, "click colored cap restores bubble");
  // Disable again, click folder frame to expand.
  await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-bubble-entry-enabled", identity: "normal:张三", enabled: false }));
  await wait();
  await page.locator(".v12-folder-toggle").click({ force: true });
  await wait();
  s = await read();
  assert(s.drawer && JSON.stringify(s.items) === '["张三"]' && s.capCount === 1, "click frame expands drawer listing dormant bubble");
  await page.screenshot({ path: "artifacts/bubble-folder-implemented.png" });
  // Click drawer item restores; drawer remains open and updates count.
  await page.locator(".v12-dormant-item").click({ force: true });
  await wait(350);
  s = await read();
  assert(JSON.stringify(s.active) === '["张三","李四"]' && s.capCount === 0 && JSON.stringify(s.items) === "[]", "click drawer item restores and updates count");
  // Put back in folder, then drag the drawer item onto row 2 at a new x.
  await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-bubble-entry-enabled", identity: "normal:张三", enabled: false }));
  await wait();
  let item = await page.locator(".v12-dormant-item").boundingBox();
  let panel = await page.locator(".v12-bubble-panel").boundingBox();
  await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
  await page.mouse.down();
  await page.mouse.move(panel.x + 180, panel.y + 50, { steps: 12 });
  await page.mouse.up();
  await wait(450);
  s = await read();
  assert(JSON.stringify(s.active) === '["张三","李四"]' && s.capCount === 0, "drag out from drawer restores active bubble");
  assert(s.layout["normal:张三"].row === 2 && s.layout["normal:张三"].x === 180, `drag out places bubble at target row/x: ${JSON.stringify(s.layout)}`);
  // Collapse button closes the flyout without changing state.
  await page.locator(".v12-folder-drawer .collapse-pill").click({ force: true });
  await wait();
  s = await read();
  assert(!s.drawer && JSON.stringify(s.active) === '["张三","李四"]' && s.error === null, "collapse closes drawer, active bubbles and runtime intact");
  console.log(`V12 bubble folder E2E passed: ${checks} assertions (drag in, colored caps, expand, click restore, drag out, collapse)`);
  await page.close();
} finally {
  await browser.close();
}
