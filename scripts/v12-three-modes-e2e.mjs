import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.V12_THREE_MODES_URL ?? "http://127.0.0.1:5173/formal.html";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const passed = [];
const quickCandidates = [
  { kind: "captured", target: "妊娠", tones: [4, 1], entry: { id: "q", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 1, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 } },
  { kind: "lexicon", target: "人参", entry: { text: "人参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 10 } },
  { kind: "lexicon", target: "人神", entry: { text: "人神", syllables: ["ren", "shen"], tones: [2, 4], key: "renshen", weight: 9 } },
  { kind: "lexicon", target: "壬申", entry: { text: "壬申", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 8 } },
  { kind: "lexicon", target: "仁参", entry: { text: "仁参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 7 } },
  { kind: "lexicon", target: "认神", entry: { text: "认神", syllables: ["ren", "shen"], tones: [4, 4], key: "renshen", weight: 6 } },
];

async function open(mode) {
  const context = await browser.newContext({ viewport: { width: 1214, height: 420 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${base}?ui=v12&layout=${mode}`, { waitUntil: "networkidle" });
  await page.evaluate((items) => {
    const d = window.__stateFormalDev;
    window.__asked = [];
    window.__learned = [];
    d.client.queryQuickSuggestions = async (raw) => { window.__asked.push(raw); return raw === "renshen" ? items : []; };
    d.client.captureQuickSuggestion = (source, target) => { window.__learned.push([source, target]); };
  }, quickCandidates);
  return { context, page };
}
async function test(name, fn) {
  try { await fn(); passed.push(name); console.log(`  ✓ ${name}`); }
  catch (error) { console.error(`  ✗ ${name}\n${error?.stack ?? error}`); throw error; }
}
async function compose(page, raw) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: raw, selectionStart: raw.length, selectionEnd: raw.length });
  await cdp.send("Input.insertText", { text: raw });
  await page.waitForTimeout(320);
}

try {
  console.log("Three-mode UI scenarios:");
  await test("新手模式简洁：三个模式入口、无完整气泡与快捷键托盘，候选浮层带文字且默认不自动记住", async () => {
    const { context, page } = await open("novice");
    try {
      assert.match(await page.locator(".app").getAttribute("class"), /\bnovice\b/);
      assert.equal(await page.locator(".proto-btn[data-action='set-layout']").count(), 3);
      assert.deepEqual((await page.locator(".proto-btn[data-action='set-layout']").allInnerTexts()).map((s) => s.trim()), ["新手模式", "新手完整模式", "进阶模式"]);
      for (const sel of [".v12-ext-controls", ".v12-shortcut-tray", ".v12-guided-table", ".v12-bubble-gateway-btn", "[data-quick-folder]"]) assert.equal(await page.locator(sel).count(), 0, sel);
      assert.ok(await page.locator(".fn-rows .fn-row").count() >= 3, "legacy concise core rows remain without advanced bubble chrome");
      await page.locator(".editor-content").click();
      await compose(page, "renshen");
      const popup = page.locator(".v12-quick-suggestions");
      assert.equal(await popup.isVisible(), true);
      assert.match(await popup.locator(".v12-novice-candidate-guide").innerText(), /候选词 · 拼音 renshen · 第1组，共2组 · 记住这个词：关/);
      assert.match(await popup.locator(".v12-novice-candidate-help").innerText(), /按数字1–4选择 · 逗号看下一组 · Esc取消/);
      assert.equal(await popup.locator(".v12-quick-capture-led").innerText(), "○");
      await page.keyboard.press("2");
      await page.waitForTimeout(180);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "人参");
      assert.deepEqual(await page.evaluate(() => window.__learned), [], "simple novice does not capture without explicit opt-in");
      await page.keyboard.press("Control+z");
      await page.locator(".editor-content").focus();
      await compose(page, "renshen");
      await page.locator(".v12-quick-capture-led").click();
      assert.match(await popup.locator(".v12-novice-candidate-guide").innerText(), /记住这个词：开/);
    } finally { await context.close(); }
  });

  await test("新手完整模式复用完整模板：常驻操作表、完整控件、捕获默认关闭、快捷键显示 Ctrl+→", async () => {
    const { context, page } = await open("novice-full");
    try {
      const cls = await page.locator(".app").getAttribute("class");
      assert.match(cls, /\badv\b/); assert.match(cls, /\bguided\b/); assert.match(cls, /has-shortcuts/);
      const table = page.locator(".v12-guided-table");
      await table.waitFor({ state: "visible" });
      const text = await table.innerText();
      for (const word of ["操作表", "移动单位", "F2", "快捷建议", "Enter 出栈", "Ctrl+Z", "气泡管理"]) assert.ok(text.includes(word), `guided table missing ${word}`);
      assert.equal(await page.locator(".v12-quick-menu-btn").count(), 1);
      assert.equal(await page.locator(".v12-voice-split").count(), 1);
      assert.equal(await page.locator(".v12-bubble-gateway-btn").count(), 1);
      const bars = await page.evaluate(() => ({ bottom: document.querySelector(".bottom-row").getBoundingClientRect().height, fn: document.querySelector(".fn-pane").getBoundingClientRect().height, tray: document.querySelector(".v12-shortcut-tray").getBoundingClientRect().toJSON(), table: document.querySelector(".v12-guided-table").getBoundingClientRect().toJSON(), enter: document.querySelector(".rl-row.enter").getBoundingClientRect().toJSON() }));
      assert.ok(bars.bottom >= 200, `guided panel must expand for operation table, got ${bars.bottom}`);
      assert.ok(bars.table.y + bars.table.height <= bars.tray.y, "operation table sits above shortcut tray");
      const shortcut = page.locator(".v12-shortcut-bubble[data-shortcut-key='5']");
      assert.equal(await shortcut.innerText(), "Ctrl+5 → (๑•̀ㅂ•́)و✧");
      assert.equal(await shortcut.getAttribute("tabindex"), "-1");
      await page.locator(".editor-content").click();
      await compose(page, "renshen");
      assert.equal(await page.locator(".v12-quick-capture-led").innerText(), "○", "guided mode fresh preference starts conservative");
      assert.ok((await page.locator(".v12-quick-suggestions").innerText()).includes("记住这个词：关"));
      await page.keyboard.press("Escape");
    } finally { await context.close(); }
  });

  await test("进阶快捷键气泡：默认8项、格式 N> 内容、点击=Ctrl宏、一步撤销", async () => {
    const { context, page } = await open("advanced");
    try {
      assert.equal(await page.locator(".v12-guided-table").count(), 0, "advanced stays compact without operation table");
      const tray = page.locator(".v12-shortcut-tray");
      await tray.waitFor({ state: "visible" });
      const buttons = tray.locator(".v12-shortcut-bubble");
      assert.equal(await buttons.count(), 8);
      assert.deepEqual(await buttons.evaluateAll((els) => els.map((e) => e.dataset.shortcutKey)), ["5", "6", "7", "8", "9", "0", "-", "="]);
      assert.equal(await buttons.nth(0).innerText(), "5> (๑•̀ㅂ•́)و✧");
      assert.equal(await buttons.nth(1).innerText(), "6> =￣ω￣=");
      assert.equal(await buttons.nth(7).innerText(), "=> (╯°□°）╯︵ ┻━┻");
      for (const el of await buttons.all()) assert.equal(await el.getAttribute("tabindex"), "-1");
      await page.locator(".editor-content").click();
      await buttons.nth(1).click();
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "=￣ω￣=");
      assert.deepEqual(await page.evaluate(() => window.__learned), [], "shortcut bubbles are not quick-suggestion captures");
      await page.keyboard.press("Control+z");
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "");
      assert.equal(await page.locator(".v12-quick-menu-btn").innerText().then((s) => /\d/.test(s)), false, "shortcuts do not inflate quick suggestion count");
    } finally { await context.close(); }
  });

  await test("快捷键气泡随 quickSymbols 更新：自定义颜文字、重复多行可见符号、HTML转义、空值隐藏、全部清空收起托盘", async () => {
    const { context, page } = await open("advanced");
    try {
      await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "⤙ < ྀི", "6": "", "7": "第一行\n第二行\t尾", "8": "<b>x</b>", "9": "", "0": "", "-": "", "=": "" } }));
      await page.waitForTimeout(180);
      const buttons = page.locator(".v12-shortcut-bubble");
      assert.equal(await buttons.count(), 3);
      assert.deepEqual(await buttons.evaluateAll((els) => els.map((e) => e.dataset.shortcutKey)), ["5", "7", "8"]);
      const b5 = page.locator(".v12-shortcut-bubble[data-shortcut-key='5']");
      assert.equal(await b5.innerText(), "5> ⤙ < ྀི");
      const b7 = page.locator(".v12-shortcut-bubble[data-shortcut-key='7']");
      assert.equal(await b7.innerText(), "7> 第一行↵第二行⇥尾");
      assert.equal(await b7.getAttribute("data-shortcut-text"), "第一行\n第二行\t尾");
      const b8 = page.locator(".v12-shortcut-bubble[data-shortcut-key='8']");
      assert.equal(await b8.innerText(), "8> <b>x</b>");
      assert.equal(await b8.locator("b").count(), 0, "shortcut text is never interpreted as markup");
      await page.locator(".editor-content").click();
      await b5.click();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "⤙ < ྀི");
      await b8.click();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "⤙ < ྀི<b>x</b>");
      await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "", "6": "", "7": "", "8": "", "9": "", "0": "", "-": "", "=": "" } }));
      await page.waitForTimeout(180);
      assert.equal(await page.locator(".v12-shortcut-tray").count(), 0);
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 0);
      assert.doesNotMatch(await page.locator(".app").getAttribute("class"), /has-shortcuts/);
      const height = await page.evaluate(() => document.querySelector(".bottom-row").getBoundingClientRect().height);
      assert.equal(height, 96, "advanced row returns compact height when no shortcuts configured");
      await page.locator(".editor-content").click();
      const before = await page.evaluate(() => window.__stateFormalDev.runtime.text);
      await page.keyboard.press("Control+5");
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), before, "cleared mapping is a safe no-op");
    } finally { await context.close(); }
  });

  await test("进阶快捷键气泡与普通/快捷气泡共同存在：托盘独立不占轨道、仍可切回三模式", async () => {
    const { context, page } = await open("advanced");
    try {
      await page.evaluate(() => {
        const d = window.__stateFormalDev;
        d.client.send({ type: "set-config", config: { replacements: ["_张三"], aliases: { _他: ["他", "她", "它"] } } });
        d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 } } });
        d.ui.quickEntries = [{ id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 1, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 }];
        d.ui.renderFunctionPane(d.ui.currentView);
      });
      await page.waitForTimeout(650);
      const tray = page.locator(".v12-shortcut-tray");
      await tray.waitFor({ state: "visible" });
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 8);
      assert.equal(await page.locator(".v12-shortcut-bubble[data-layer-key]").count(), 0, "shortcuts stay outside draggable/gateway bubble layer");
      const geom = await page.evaluate(() => ({ panel: document.querySelector(".v12-bubble-panel").getBoundingClientRect().toJSON(), tray: document.querySelector(".v12-shortcut-tray").getBoundingClientRect().toJSON(), quick: document.querySelector(".v12-quick-bubble").getBoundingClientRect().toJSON() }));
      assert.ok(geom.panel.bottom <= geom.tray.y + 1, "tray sits below user bubble panel, not over it");
      assert.ok(geom.quick.y >= geom.panel.y && geom.quick.bottom <= geom.panel.bottom);
      const before = await page.evaluate(() => window.__stateFormalDev.runtime.text);
      await page.locator(".v12-bubble-gateway-btn").click();
      await page.waitForTimeout(100);
      for (let i = 0; i < 7; i++) { await page.keyboard.press("Tab"); assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("v12-shortcut-bubble")), false); }
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.__stateFormalDev.ui.setLayout("novice"));
      await page.waitForTimeout(100);
      assert.equal(await page.locator(".v12-shortcut-tray").count(), 0);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), before);
    } finally { await context.close(); }
  });

  console.log(`\n${passed.length} three-mode scenarios passed.`);
} finally { await browser.close(); }
