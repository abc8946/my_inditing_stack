import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.V12_GROUPS_URL ?? "http://127.0.0.1:5213/formal.html?ui=v12&layout=advanced";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const empty = { "5": "", "6": "", "7": "", "8": "", "9": "", "0": "", "-": "", "=": "" };
const make = (id, value) => ({ id, symbols: { ...empty, ...value } });
const passed = [];
async function test(name, run) {
  const context = await browser.newContext({ viewport: { width: 1214, height: 500 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try { await page.goto(url, { waitUntil: "networkidle" }); await run(page); assert.deepEqual(errors, []); passed.push(name); console.log("  ✓ " + name); }
  finally { await context.close(); }
}
try {
  await test("首次初始化自动放置默认组：唯一启用组 gid=1，标签为第一项完整内容", async (page) => {
    const initial = await page.evaluate(() => window.__stateFormalDev.runtime.settings.shortcutGroups);
    assert.equal(initial.groups[0].id, "default");
    assert.equal(initial.placements.default.enabled, true);
    assert.equal(JSON.stringify(initial).includes('"gid"'), false);
    const bubbles = page.locator(".v12-group-bubble");
    assert.deepEqual(await bubbles.allInnerTexts(), ["1 (๑•̀ㅂ•́)و✧"]);
    assert.equal(await bubbles.first().getAttribute("class").then((s) => s.includes("is-active")), true);
    assert.equal(await page.locator(".v12-shortcut-bubble[data-shortcut-key]").count(), 0, "old per-key bubbles no longer rendered");
  });

  await test("动态 gid 按 row→x 排序；移动后重新编号但保持稳定 id 激活状态", async (page) => {
    const state = { schema: 1, initialized: true, groups: [make("a", { "5": "甲一", "6": "甲二" }), make("b", { "5": "乙一" })], placements: { a: { enabled: true, row: 0, x: 180 }, b: { enabled: true, row: 0, x: 30 } }, activeId: "a" };
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(150);
    assert.deepEqual(await page.locator(".v12-group-bubble").allInnerTexts(), ["1 乙一", "2 甲一"]);
    assert.equal(await page.locator(".v12-group-bubble.is-active").innerText(), "2 甲一");
    state.placements.b.x = 250;
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(150);
    assert.deepEqual(await page.locator(".v12-group-bubble").allInnerTexts(), ["1 甲一", "2 乙一"]);
    assert.equal(await page.locator(".v12-group-bubble.is-active").innerText(), "1 甲一");
  });

  await test("Ctrl↑↓ 仅在启用组间循环、跳过停用组、使用当前组映射插入", async (page) => {
    const state = { schema: 1, initialized: true, groups: [make("a", { "5": "甲" }), make("b", { "5": "乙" }), make("c", { "5": "丙" }), make("d", { "5": "丁" })], placements: { a: { enabled: true, row: 1, x: 8 }, b: { enabled: true, row: 0, x: 8 }, c: { enabled: false, row: 0, x: 1 }, d: { enabled: true, row: 0, x: 80 } }, activeId: "a" };
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(150);
    await page.locator(".editor-content").click({ position: { x: 500, y: 15 } });
    const active = () => page.locator(".v12-group-bubble.is-active").innerText();
    assert.equal(await active(), "3 甲");
    await page.keyboard.down("Control"); await page.keyboard.press("ArrowDown"); await page.waitForTimeout(100);
    assert.equal(await active(), "1 乙", "wrap from last to first enabled, skipping dormant c");
    await page.keyboard.press("5"); await page.waitForTimeout(100); await page.keyboard.up("Control"); await page.waitForTimeout(60);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "乙");
    await page.keyboard.press("Control+ArrowUp"); await page.waitForTimeout(100);
    assert.equal(await active(), "3 甲");
    await page.keyboard.press("Control+ArrowUp"); await page.waitForTimeout(100);
    assert.equal(await active(), "2 丁");
  });

  await test("三文件夹均为36×21紧凑尺寸；右键停用当前组后高亮回退，靛蓝抽屉以x占位，点击恢复重新算gid", async (page) => {
    const state = { schema: 1, initialized: true, groups: [make("a", { "5": "甲一" }), make("b", { "5": "乙一" }), make("c", { "5": "丙一" })], placements: { a: { enabled: true, row: 0, x: 30 }, b: { enabled: true, row: 0, x: 180 }, c: { enabled: false, row: 0, x: 8 } }, activeId: "a" };
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(180);
    for (const selector of [".v12-folder.v12-folder-compact", ".v12-shortcut-group-layer ~ .v12-group-folder", ".v12-group-folder"]) {
      const count = await page.locator(selector).count();
      if (count) { const boxes = await page.locator(selector).evaluateAll((els) => els.map((e) => ({ w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }))); for (const box of boxes) { assert.equal(box.w, 36); assert.equal(box.h, 21); } }
    }
    assert.equal((await page.locator(".v12-group-folder .badge").innerText()).trim(), "1");
    await page.locator(".v12-group-bubble.is-active").click({ button: "right" });
    await page.waitForTimeout(180);
    assert.deepEqual(await page.locator(".v12-group-bubble").evaluateAll((els) => els.map((e) => ({ text: e.innerText, active: e.classList.contains("is-active") }))), [{ text: "1 乙一", active: true }]);
    assert.equal((await page.locator(".v12-group-folder .badge").innerText()).trim(), "2");
    await page.locator(".v12-group-folder .v12-folder-toggle").evaluate((el) => el.click());
    await page.waitForTimeout(120);
    assert.deepEqual((await page.locator(".v12-group-dormant-item").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")), ["x 甲一", "x 丙一"]);
    const drawerBg = await page.locator(".v12-group-folder-drawer").evaluate((el) => getComputedStyle(el).borderColor);
    assert.ok(drawerBg.length > 0);
    await page.locator(".v12-group-dormant-item").first().evaluate((el) => el.click());
    await page.waitForTimeout(180);
    assert.deepEqual(await page.locator(".v12-group-bubble").evaluateAll((els) => els.map((e) => ({ text: e.innerText, active: e.classList.contains("is-active") }))), [{ text: "1 甲一", active: false }, { text: "2 乙一", active: true }]);
    assert.equal((await page.locator(".v12-group-folder .badge").innerText()).trim(), "1");
  });

  await test("全部停用：无组气泡、Ctrl↑↓与Ctrl+5安全无操作；单击文件夹帽可恢复为当前组gid1", async (page) => {
    const state = { schema: 1, initialized: true, groups: [make("a", { "5": "甲一" }), make("b", { "5": "乙一" })], placements: { a: { enabled: false, row: 0, x: 8 }, b: { enabled: false, row: 0, x: 100 } }, activeId: "a" };
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(180);
    assert.equal(await page.locator(".v12-group-bubble").count(), 0);
    assert.equal((await page.locator(".v12-group-folder .badge").innerText()).trim(), "2");
    await page.locator(".editor-content").click({ position: { x: 500, y: 15 } });
    await page.keyboard.press("Control+ArrowDown"); await page.waitForTimeout(100);
    assert.equal(await page.locator(".v12-group-bubble").count(), 0);
    await page.keyboard.press("Control+5"); await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "");
    await page.locator(".v12-group-folder .v12-folder-cap").first().evaluate((el) => el.click());
    await page.waitForTimeout(180);
    const restored = await page.locator(".v12-group-bubble").allInnerTexts();
    assert.equal(restored.length, 1);
    assert.match(restored[0], /^1 甲一$|^1 乙一$/);
    assert.equal(await page.locator(".v12-group-bubble.is-active").count(), 1);
  });

  await test("真实拖动：抽屉x占位拖入面板按指针落点写row/x并得到gid；栏内换位重排；气泡拖回靛蓝抽屉停用", async (page) => {
    const state = { schema: 1, initialized: true, groups: [make("a", { "5": "甲一" }), make("b", { "5": "乙一" }), make("c", { "5": "丙一" })], placements: { a: { enabled: true, row: 0, x: 30 }, b: { enabled: true, row: 0, x: 180 }, c: { enabled: false, row: 1, x: 100 } }, activeId: "a" };
    await page.evaluate((s) => window.__stateFormalDev.client.send({ type: "set-shortcut-groups", state: s }), state);
    await page.waitForTimeout(180);
    await page.locator(".v12-group-folder .v12-folder-toggle").evaluate((el) => el.click());
    await page.waitForTimeout(100);
    const panel = page.locator(".v12-bubble-panel");
    await page.locator(".v12-group-dormant-item").first().dragTo(panel, { targetPosition: { x: 100, y: 33 } });
    await page.waitForTimeout(220);
    let model = await page.evaluate(() => window.__stateFormalDev.runtime.settings.shortcutGroups);
    assert.equal(model.placements.c.enabled, true);
    assert.equal(model.placements.c.row, 1);
    assert.ok(Math.abs(model.placements.c.x - 100) < 18, "drop computes x from pointer location minus grab offset");
    assert.deepEqual(await page.locator(".v12-group-bubble").evaluateAll((els) => els.map((e) => [e.innerText, e.dataset.gid, e.style.left, e.style.top])), [["1 甲一", "1", "30px", "0px"], ["2 乙一", "2", "180px", "0px"], ["3 丙一", "3", "100px", "22px"]]);
    await page.locator('.v12-group-bubble[data-shortcut-group="a"]').dragTo(panel, { targetPosition: { x: 260, y: 55 } });
    await page.waitForTimeout(220);
    assert.deepEqual(await page.locator(".v12-group-bubble").evaluateAll((els) => els.map((e) => [e.innerText, e.dataset.gid, e.style.left, e.style.top])), [["1 乙一", "1", "180px", "0px"], ["2 丙一", "2", "100px", "22px"], ["3 甲一", "3", "236px", "44px"]]);
    await page.locator('.v12-group-bubble[data-shortcut-group="b"]').dragTo(page.locator(".v12-group-folder-drawer"), { targetPosition: { x: 100, y: 85 } });
    await page.waitForTimeout(240);
    assert.deepEqual(await page.locator(".v12-group-bubble").allInnerTexts(), ["1 丙一", "2 甲一"]);
    assert.deepEqual((await page.locator(".v12-group-dormant-item").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")), ["x 乙一"]);
    model = await page.evaluate(() => window.__stateFormalDev.runtime.settings.shortcutGroups);
    assert.equal(model.placements.b.enabled, false, "drop on indigo drawer disables without deleting placement");
    assert.equal(model.placements.b.x, 180);
  });

  console.log(`\n${passed.length} shortcut-group scenarios passed.`);
} finally { await browser.close(); }
