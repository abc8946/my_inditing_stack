#!/usr/bin/env node
/** Capture raw rendered DOM states (CSS inlined by Vite) for video handoff. Static snapshots only; no final illustrations. */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const base = process.env.V12_HANDOFF_URL ?? "http://127.0.0.1:5226/formal.html?ui=v12&layout=advanced";
const out = resolve("docs/handoff/html"); mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
async function open(h = 330) { const context = await browser.newContext({ viewport: { width: 1214, height: h } }); const page = await context.newPage(); await page.goto(base, { waitUntil: "networkidle" }); await page.waitForTimeout(500); return { context, page }; }
async function save(page, file, note) {
  const html = await page.evaluate((note) => {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll("script, link[rel=modulepreload], link[rel=stylesheet]").forEach((el) => el.remove());
    clone.querySelector(".v12-devbar")?.remove();
    clone.querySelector("meta[name='handoff-state']")?.remove();
    const meta = document.createElement("meta"); meta.name = "handoff-state"; meta.content = note; clone.querySelector("head")?.appendChild(meta);
    return "<!doctype html>\n" + clone.outerHTML;
  }, note);
  writeFileSync(resolve(out, file), html, "utf8");
  console.log(file, html.length, "bytes", "styles", await page.locator("style").count(), "scripts", await page.locator("script").count());
}
const rich = async (page) => {
  const placements = { default: { enabled: true, row: 0, x: 205 }, "builtin-shrug": { enabled: true, row: 1, x: 235 } };
  const files = ["default", "builtin-cheerful", "builtin-cute", "builtin-shrug", "from-xiaokelisi"];
  const groups = files.map((id) => { const g = JSON.parse(readFileSync(`resources/shortcut-groups/contributions/${id}.json`, "utf8")); return { id: g.id, name: g.name, symbols: g.symbols }; });
  await page.evaluate(({ groups, placements }) => {
    const d = window.__stateFormalDev;
    d.client.send({ type: "set-config", config: { replacements: ["_张三", "_张叁"], aliases: { _他: ["他", "她", "它"] } } });
    d.client.send({ type: "set-bubble-layout", layout: { "alias:他": { row: 0, x: 10 } } });
    d.client.send({ type: "set-shortcut-groups", state: { schema: 1, initialized: true, builtinCatalogVersion: 1, groups, placements, activeId: "default" } });
    d.ui.quickEntries = [{ id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 3, enabled: true, row: 1, x: 8, createdAt: 1, updatedAt: 1 }, { id: "q2", target: "璀璨", triggers: ["cuican"], origin: "manual", count: 0, enabled: true, row: 2, x: 100, createdAt: 1, updatedAt: 1 }];
  }, { groups, placements });
  await page.waitForTimeout(650); await page.evaluate(() => window.__stateFormalDev.ui.renderFunctionPane(window.__stateFormalDev.ui.currentView)); await page.waitForTimeout(200);
};
try {
  { const { context, page } = await open(270); await page.evaluate(() => window.__stateFormalDev.client.send({ type: "insert-text", text: "明天上午九点开会，请提前准备材料。" })); await page.waitForTimeout(300); await save(page, "01-input-written.html", "待写入：输入栈已有一句完整中文，焦点仍在输入栈。期望操作：按 Enter 或点击右下角“写入”按钮。"); await context.close(); }
  { const { context, page } = await open(350); const items = [{ kind: "captured", target: "妊娠", tones: [4, 1], entry: { id: "q1", target: "妊娠", triggers: ["renshen"], origin: "auto", count: 3, enabled: true, row: 0, x: 0, createdAt: 1, updatedAt: 1 } }, { kind: "lexicon", target: "人参", entry: { text: "人参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 10 } }, { kind: "lexicon", target: "人神", entry: { text: "人神", syllables: ["ren", "shen"], tones: [2, 4], key: "renshen", weight: 9 } }, { kind: "lexicon", target: "壬申", entry: { text: "壬申", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 8 } }, { kind: "lexicon", target: "仁参", entry: { text: "仁参", syllables: ["ren", "shen"], tones: [2, 1], key: "renshen", weight: 7 } }]; await page.evaluate((items) => { const d = window.__stateFormalDev; d.client.queryQuickSuggestions = async () => items; d.ui.quickCaptureEnabled = true; }, items); const cdp = await context.newCDPSession(page); await page.locator(".editor-content").click({ position: { x: 500, y: 15 } }); await cdp.send("Input.imeSetComposition", { text: "renshen", selectionStart: 7, selectionEnd: 7 }); await cdp.send("Input.insertText", { text: "renshen" }); await page.waitForTimeout(500); await save(page, "02-candidates-capture-on.html", "候选浮层已打开：捕获灯为绿色实心●，第一候选为已捕获“妊娠”，第二行显示逗号后的预览。期望操作：点击绿色捕获灯可演示关闭；或按数字1/点击“1 ★ 妊娠”演示选择。"); await context.close(); }
  { const { context, page } = await open(340); await rich(page); await save(page, "03-alias-and-groups.html", "丰富气泡状态：左侧有普通别名“他”、青色快捷建议“妊娠”“璀璨”、淡靛蓝已开启组“1 经典颜文字”“2 无奈吐槽”，右侧三色文件夹。期望操作：左键单击“他”气泡切换默认用词；或点击“2 无奈吐槽”使其成为当前组；可另录拖动。"); await context.close(); }
  { const { context, page } = await open(280); await page.evaluate(() => window.__stateFormalDev.client.send({ type: "insert-text", text: "第一行内容\n\n第三行 abc\n第四行" })); await page.waitForTimeout(250); await page.locator(".editor-content").click({ position: { x: 500, y: 15 } }); await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp"); await page.waitForTimeout(250); await save(page, "04-line-start-after-up.html", "多行输入栈：已从第四行按两次↑，当前停在空行行首（逻辑第三行，cursor=6）。期望操作：再按↑到首行行首；或按↓到空行／第三行行首。Alt+↑/↓才是移动外部编辑器当前行。"); await context.close(); }
  { const { context, page } = await open(340); await rich(page); await page.locator(".editor-content").click({ position: { x: 500, y: 15 } }); await page.keyboard.down("Control"); await page.waitForTimeout(220); await save(page, "05-ctrl-held.html", "按住 Ctrl 的状态：输入栈内侧底部浮出提示栏，开头写当前组1经典颜文字及Ctrl+↑↓切换组提示，之后列5…=全部内容。期望操作：保持按住 Ctrl，再按6或点击画面演示选择；最后松开 Ctrl 演示提示栏消失。"); await page.keyboard.up("Control"); await context.close(); }
  { const { context, page } = await open(320); await page.locator(".v12-group-folder .v12-folder-toggle").evaluate((el) => el.click()); await page.waitForTimeout(250); await save(page, "06-indigo-folder-open.html", "靛蓝文件夹已展开：仅经典颜文字开启于气泡栏，文件夹列出x 开心庆祝、x 卖萌日常、x 无奈吐槽、x 来自小可莉丝。期望操作：点击“x 无奈吐槽”或对应颜色帽启用；也可在真实交互版中把它拖入气泡栏第一或第二排。"); await context.close(); }
} finally { await browser.close(); }
