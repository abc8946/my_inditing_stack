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

  await test("新手完整模式复用完整模板：常驻操作表、完整控件、捕获默认关闭、快捷键只显示按键与内容", async () => {
    const { context, page } = await open("novice-full");
    try {
      const cls = await page.locator(".app").getAttribute("class");
      assert.match(cls, /\badv\b/); assert.match(cls, /\bguided\b/); assert.doesNotMatch(cls, /has-shortcuts/);
      const table = page.locator(".v12-guided-table");
      await table.waitFor({ state: "visible" });
      const text = await table.innerText();
      for (const word of ["操作表", "移动单位", "F2", "快捷建议", "Enter 出栈", "Ctrl+Z", "气泡管理"]) assert.ok(text.includes(word), `guided table missing ${word}`);
      assert.equal(await page.locator(".v12-quick-menu-btn").count(), 1);
      assert.equal(await page.locator(".v12-voice-split").count(), 1);
      assert.equal(await page.locator(".v12-bubble-gateway-btn").count(), 1);
      const bars = await page.evaluate(() => ({ bottom: document.querySelector(".bottom-row").getBoundingClientRect().height, fn: document.querySelector(".fn-pane").getBoundingClientRect().height, panel: document.querySelector(".v12-bubble-panel").getBoundingClientRect().toJSON(), table: document.querySelector(".v12-guided-table").getBoundingClientRect().toJSON(), enter: document.querySelector(".rl-row.enter").getBoundingClientRect().toJSON() }));
      assert.ok(bars.bottom >= 200, `guided panel must expand for operation table, got ${bars.bottom}`);
      assert.ok(bars.table.y >= bars.panel.bottom, "operation table sits below normal bubble rows");
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 0, "untouched built-in kaomoji do not occupy persistent bubbles");
      await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "⤙ < ྀི", "7": "自定义内容" } }));
      await page.waitForTimeout(160);
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 2, "only persistent custom overrides become bubbles");
      const shortcut = page.locator(".v12-shortcut-bubble[data-shortcut-key='5']");
      assert.equal(await shortcut.innerText(), "5 ⤙ < ྀི");
      const guidedShortcut = await page.evaluate(() => ({ shortcut: document.querySelector(".v12-shortcut-bubble").getBoundingClientRect().toJSON(), panel: document.querySelector(".v12-bubble-panel").getBoundingClientRect().toJSON() }));
      assert.ok(guidedShortcut.shortcut.y >= guidedShortcut.panel.y && guidedShortcut.shortcut.bottom <= guidedShortcut.panel.bottom, "guided shortcut bubble is inside the normal panel");
      assert.match(await shortcut.getAttribute("aria-label"), /^Ctrl\+5 /, "accessible hint retains full shortcut");
      assert.match(await shortcut.getAttribute("title"), /^Ctrl\+5 /);
      assert.equal(await shortcut.getAttribute("tabindex"), "-1");
      await page.locator(".editor-content").click();
      await compose(page, "renshen");
      assert.equal(await page.locator(".v12-quick-capture-led").innerText(), "○", "guided mode fresh preference starts conservative");
      assert.ok((await page.locator(".v12-quick-suggestions").innerText()).includes("记住这个词：关"));
      await page.keyboard.press("Escape");
    } finally { await context.close(); }
  });

  await test("进阶快捷键气泡只显示持久化自定义项：默认不占面板，胶囊显示按键与内容，点击=Ctrl宏且一步撤销", async () => {
    const { context, page } = await open("advanced");
    try {
      assert.equal(await page.locator(".v12-guided-table").count(), 0, "advanced stays compact without operation table");
      assert.equal(await page.locator(".v12-shortcut-tray").count(), 0, "no dedicated shortcut tray");
      const panel = page.locator(".v12-bubble-panel");
      await panel.waitFor({ state: "visible" });
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 0, "built-in defaults alone create no persistent bubbles");
      assert.ok(Number(await page.evaluate(() => document.querySelector(".bottom-row").getBoundingClientRect().height)) === 96, "advanced keeps original compact height");
      await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "⤙ < ྀི", "6": "我的笑脸", "=": "我的等号" } }));
      await page.waitForTimeout(160);
      const buttons = panel.locator(".v12-shortcut-bubble");
      assert.equal(await buttons.count(), 3, "only changed persistent values become bubbles");
      assert.deepEqual(await buttons.evaluateAll((els) => els.map((e) => e.dataset.shortcutKey)), ["5", "6", "="]);
      assert.ok(Number(await page.evaluate(() => document.querySelector(".bottom-row").getBoundingClientRect().height)) === 96, "advanced keeps original compact height with default shortcuts");
      const rounded = await buttons.nth(0).evaluate((el) => { const c = getComputedStyle(el); return { radius: parseFloat(c.borderRadius), top: el.getBoundingClientRect().top, panelTop: el.closest(".v12-bubble-panel").getBoundingClientRect().top }; });
      assert.ok(rounded.radius >= 10, "shortcut is a normal capsule-shaped bubble");
      assert.ok([0, 22, 44].some((dy) => Math.abs(rounded.top - rounded.panelTop - dy) < 0.6), "shortcut sits on one of the three ordinary bubble rows");
      assert.equal(await buttons.nth(0).innerText(), "5 ⤙ < ྀི");
      assert.equal(await buttons.nth(1).innerText(), "6 我的笑脸");
      assert.equal(await buttons.nth(2).innerText(), "= 我的等号");
      assert.ok((await buttons.evaluateAll((els) => els.map((e) => e.innerText))).every((text) => !/[>→]|Ctrl\+/.test(text)), "visible shortcut bubbles contain only leading key and content");
      for (const el of await buttons.all()) assert.equal(await el.getAttribute("tabindex"), "-1");
      await page.locator(".editor-content").click();
      await buttons.nth(1).click();
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "我的笑脸");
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
      assert.equal(await b5.innerText(), "5 ⤙ < ྀི");
      const b7 = page.locator(".v12-shortcut-bubble[data-shortcut-key='7']");
      assert.equal(await b7.innerText(), "7 第一行↵第二行⇥尾");
      assert.equal(await b7.getAttribute("data-shortcut-text"), "第一行\n第二行\t尾");
      const b8 = page.locator(".v12-shortcut-bubble[data-shortcut-key='8']");
      assert.equal(await b8.innerText(), "8 <b>x</b>");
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
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 0);
      assert.equal(await page.locator(".v12-shortcut-layer").count(), 0);
      assert.doesNotMatch(await page.locator(".app").getAttribute("class"), /has-shortcuts/);
      const height = await page.evaluate(() => document.querySelector(".bottom-row").getBoundingClientRect().height);
      assert.equal(height, 96, "advanced row stays compact with shortcuts configured or cleared");
      await page.locator(".editor-content").click();
      const before = await page.evaluate(() => window.__stateFormalDev.runtime.text);
      await page.keyboard.press("Control+5");
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), before, "cleared mapping is a safe no-op");
    } finally { await context.close(); }
  });

  await test("进阶快捷键气泡与普通/快捷气泡共同存在：同用三行面板、自动避让不重叠、仍可切回三模式", async () => {
    const { context, page } = await open("advanced");
    try {
      await page.evaluate(() => {
        const d = window.__stateFormalDev;
        d.client.send({ type: "set-config", config: { replacements: ["_张三"], aliases: { _他: ["他", "她", "它"] } } });
        d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 } } });
        d.ui.quickEntries = [{ id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 1, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 }];
        d.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "⤙ < ྀི", "6": "=￣ω￣=！", "7": "(｡•́︿•̀｡)？", "8": "(￣▽￣)ノ！", "9": "(´• ω •`)！", "0": "(*/ω＼*)！", "-": "(ง •̀_•́)ง！", "=": "(╯°□°）╯︵ ┻━┻！" } });
        d.ui.renderFunctionPane(d.ui.currentView);
      });
      await page.waitForTimeout(650);
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 8);
      assert.equal(await page.locator(".v12-shortcut-bubble[data-layer-key]").count(), 0, "shortcuts stay outside draggable/gateway bubble layer");
      assert.equal(await page.locator(".v12-shortcut-tray").count(), 0, "no separate shortcut rail");
      const geom = await page.evaluate(() => ({ panel: document.querySelector(".v12-bubble-panel").getBoundingClientRect().toJSON(), quick: document.querySelector(".v12-quick-bubble").getBoundingClientRect().toJSON(), shortcuts: [...document.querySelectorAll(".v12-shortcut-bubble")].map((e) => e.getBoundingClientRect().toJSON()), ordinary: [...document.querySelectorAll(".v12-bubble-panel > .v12-bubble")].map((e) => e.getBoundingClientRect().toJSON()), height: document.querySelector(".bottom-row").getBoundingClientRect().height }));
      assert.equal(geom.height, 96, "shared panel keeps advanced compact height");
      assert.ok(geom.quick.y >= geom.panel.y && geom.quick.bottom <= geom.panel.bottom);
      for (const bubble of geom.shortcuts) {
        assert.ok(bubble.left >= geom.panel.left && bubble.right <= geom.panel.right, "shortcut stays within normal panel horizontally");
        assert.ok(bubble.top >= geom.panel.top && bubble.bottom <= geom.panel.bottom, "shortcut stays within normal panel vertically");
        assert.ok([0, 22, 44].some((dy) => Math.abs(bubble.top - geom.panel.top - dy) < 0.6), "shortcut snapped to an ordinary row");
        for (const other of [...geom.ordinary, geom.quick]) assert.ok(bubble.right <= other.left || other.right <= bubble.left || bubble.bottom <= other.top || other.bottom <= bubble.top, "shortcut must not overlap a user bubble");
      }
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

  await test("按住 Ctrl 从底部上浮长栏：显示所有生效映射但气泡只留自定义，松键/失焦/AltGr 不粘连", async () => {
    const { context, page } = await open("advanced");
    try {
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 0, "built-ins alone never become bubbles");
      const hint = page.locator(".v12-ctrl-hint");
      await page.locator(".editor-content").click();
      await page.keyboard.down("Control");
      await page.waitForTimeout(180);
      await hint.waitFor({ state: "visible" });
      assert.match(await hint.innerText(), /按住 Ctrl/);
      let items = hint.locator(".v12-ctrl-hint-item");
      assert.equal(await items.count(), 8, "peek bar exposes all effective built-ins");
      assert.equal((await items.nth(0).innerText()).replace(/\s+/g, " "), "5 (๑•̀ㅂ•́)و✧");
      const box = await hint.boundingBox();
      assert.ok(box.width > 1000, "hint is a long bar across the bottom");
      const stackBox = await page.locator(".app").boundingBox();
      assert.ok(Math.abs(box.x - stackBox.x) < 1.1 && Math.abs(box.width - stackBox.width) < 1.1, "bar spans the input stack, not the viewport width");
      assert.ok(Math.abs(box.y + box.height - (stackBox.y + stackBox.height - 4)) < 1.1, "bar rises from inside the input-stack bottom edge");
      assert.ok(box.y >= stackBox.y && box.y + box.height <= stackBox.y + stackBox.height, "bar overlays within the input-stack bounds");
      assert.ok(box.y + box.height < 420 - 8, "bar is not anchored to the Webview bottom");
      assert.equal(await hint.evaluate((el) => getComputedStyle(el).pointerEvents), "none", "passive bar never intercepts clicks");
      await page.keyboard.press("5");
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "(๑•̀ㅂ•́)و✧", "held Ctrl still triggers original hotkey");
      assert.equal(await hint.isVisible(), true, "bar remains while Ctrl stays down");
      await page.keyboard.up("Control");
      await page.waitForTimeout(100);
      assert.equal(await hint.count(), 0, "key release hides bar");
      await page.keyboard.press("Control+z");
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(() => window.__stateFormalDev.runtime.text), "");
      // Persistent custom settings create bubbles; hint still also shows untouched built-ins.
      await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-quick-symbols", quickSymbols: { "5": "⤙ < ྀི", "7": "自定义七" } }));
      await page.waitForTimeout(160);
      assert.equal(await page.locator(".v12-shortcut-bubble").count(), 2);
      assert.deepEqual(await page.locator(".v12-shortcut-bubble").evaluateAll((els) => els.map((e) => e.innerText)), ["5 ⤙ < ྀི", "7 自定义七"]);
      await page.locator(".editor-content").focus();
      await page.keyboard.down("Control");
      await page.waitForTimeout(120);
      items = hint.locator(".v12-ctrl-hint-item");
      assert.equal(await items.count(), 8);
      assert.equal((await items.nth(0).innerText()).replace(/\s+/g, " "), "5 ⤙ < ྀི");
      assert.match(await items.nth(1).innerText(), /6\s+=￣ω￣=/, "untouched built-in still available via hint");
      assert.equal((await items.nth(2).innerText()).replace(/\s+/g, " "), "7 自定义七");
      await page.keyboard.up("Control");
      await page.waitForTimeout(80);
      // AltGr emits Ctrl+Alt: never show for that chord.
      await page.keyboard.down("Alt");
      await page.keyboard.down("Control");
      await page.waitForTimeout(100);
      assert.equal(await hint.count(), 0, "Ctrl+Alt does not trigger hold hint");
      await page.keyboard.up("Control");
      await page.keyboard.up("Alt");
      // Missing keyup (focus loss) must clear, not stick.
      await page.keyboard.down("Control");
      await page.waitForTimeout(100);
      assert.equal(await hint.isVisible(), true);
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.waitForTimeout(100);
      assert.equal(await hint.count(), 0, "window blur clears held state");
      await page.keyboard.up("Control");
    } finally { await context.close(); }
  });

  console.log(`\n${passed.length} three-mode scenarios passed.`);
} finally { await browser.close(); }
