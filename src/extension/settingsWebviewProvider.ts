import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import {
  DEFAULT_WORKSPACE_UI_CONFIG,
  WORKSPACE_UI_CONFIG_PATH,
  parseWorkspaceUiConfig,
  type WorkspaceUiConfig,
} from "./workspaceUiConfig";

function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]!);
}

/**
 * Left activity-bar settings view for the V12 workspace UI config. It writes
 * the same `.vscode/text-creation-input-stack.json` used by the main V12
 * webview; the config watcher then applies settings and refreshes the shell.
 */
export class SettingsWebviewProvider
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  private view: vscode.WebviewView | null = null;

  constructor(
    private readonly getConfig: () => WorkspaceUiConfig,
    private readonly saveConfig: (config: WorkspaceUiConfig) => boolean,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.onDidDispose(() => {
      if (this.view === view) {
        this.view = null;
      }
    });
    view.webview.options = { enableScripts: true };
    view.webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== "object") {
        return;
      }
      const data = message as { type?: unknown; config?: unknown };
      if (data.type !== "save") {
        return;
      }
      const parsed = parseWorkspaceUiConfig(data.config);
      const current = this.getConfig();
      // This view only edits the legacy UI/behavior switches; preserve bubble
      // v2 layout/switches and alias/bubble metadata owned by other views.
      const ok = this.saveConfig({
        ...current,
        ...parsed,
        pinnedAliases: current.pinnedAliases,
        aliasDefaults: current.aliasDefaults,
        bubbleLayout: current.bubbleLayout,
        bubblePanelInitialized: current.bubblePanelInitialized,
      });
      void view.webview.postMessage({
        type: "saved",
        ok,
        message: ok
          ? "已保存到工作区配置"
          : "无法保存：请先打开一个工作区文件夹，并确认文件可写。",
      });
    });
    view.webview.html = this.html(view.webview);
  }

  refresh(): void {
    if (this.view) {
      this.view.webview.html = this.html(this.view.webview);
    }
  }

  dispose(): void {
    this.view = null;
  }

  private html(webview: vscode.Webview): string {
    const config = this.getConfig();
    const nonce = randomBytes(16).toString("hex");
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    const value = (current: string, wanted: string) =>
      current === wanted ? " selected" : "";
    const checked = (on: boolean) => (on ? " checked" : "");
    const escAttr = (text: string) =>
      text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const defaults = JSON.stringify(DEFAULT_WORKSPACE_UI_CONFIG);
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  :root { color-scheme: dark; --bg:#1c1d21; --panel:#18191d; --line:#363840; --text:#dadce2; --muted:#9498a4; --faint:#6e737f; --amber:#e8c84b; --red:#e2706a; --lav:#aaa4e8; }
  * { box-sizing: border-box; }
  body { margin:0; padding:12px 13px 18px; background:var(--bg); color:var(--text); font:12px/1.6 "Microsoft YaHei","Segoe UI",sans-serif; }
  h2 { margin:0 0 4px; font-size:14px; font-weight:600; color:#f0f1f4; }
  .path { color:var(--faint); font:10px/1.5 "Cascadia Mono",Consolas,monospace; word-break:break-all; margin-bottom:12px; }
  .group { border-top:1px solid var(--line); padding:10px 0 2px; margin-top:4px; }
  .group:first-of-type { border-top:0; padding-top:0; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:10px; margin:7px 0; }
  label { color:#c7cad2; }
  .hint { display:block; color:var(--faint); font-size:10px; line-height:1.45; margin:1px 0 8px; }
  select { min-width:112px; background:#121316; color:#e4e6eb; border:1px solid #3a3d45; border-radius:5px; padding:4px 6px; font:inherit; }
  .quick-row { margin:5px 0; }
  .quick-row label { min-width:52px; font:12px "Cascadia Mono",Consolas,monospace; color:#d5c07e; }
  .quick-row input { min-width:0; flex:1; background:#121316; color:#e4e6eb; border:1px solid #3a3d45; border-radius:5px; padding:4px 6px; font:12px var(--ui,inherit); }
  .check-row { display:flex; align-items:flex-start; gap:8px; margin:8px 0; }
  .check-row input { margin-top:3px; accent-color:#e8c84b; }
  .check-row.red label { color:#ffc2bd; }
  .check-row.red input { accent-color:#df6661; }
  .check-hint { display:block; color:var(--faint); font-size:10px; }
  button { width:100%; margin-top:10px; padding:7px 10px; border:1px solid rgba(232,200,75,.6); border-radius:5px; background:rgba(232,200,75,.1); color:#f0dd9a; font:inherit; cursor:pointer; }
  button:hover { background:rgba(232,200,75,.16); }
  button.secondary { border-color:#3a3d45; background:#18191d; color:#b9bdc7; margin-top:6px; }
  #status { min-height:18px; margin-top:8px; font-size:10px; color:#d6c68e; }
  .note { margin-top:10px; padding-top:9px; border-top:1px solid var(--line); color:var(--faint); font-size:10px; line-height:1.6; }
  code { font-family:"Cascadia Mono",Consolas,monospace; color:#bfc3ce; }
</style>
</head>
<body>
  <h2>输入栈 · 工作区设置</h2>
  <div class="path">${esc(WORKSPACE_UI_CONFIG_PATH)}</div>
  <form id="form">
    <div class="group">
      <div class="row"><label for="profile">界面布局</label><select id="profile" name="profile">
        <option value="novice"${value(config.profile, "novice")}>新手模式</option>
        <option value="novice-full"${value(config.profile, "novice-full")}>新手完整模式</option>
        <option value="advanced"${value(config.profile, "advanced")}>进阶模式</option>
      </select></div>
      <div class="hint">选择输入栈的显示方式。保存后立即生效，输入栈顶部的模式按钮也会同步。</div>
      <div class="row"><label for="editMode">移动粒度</label><select id="editMode" name="editMode">
        <option value="character"${value(config.editMode, "character")}>字符（按单字移动）</option>
        <option value="token"${value(config.editMode, "token")}>Token（按词移动）</option>
      </select></div>
      <div class="hint">决定按一次左／右键移动多少：选“字符”逐字移动，选“词”按完整词移动。Ctrl+←/→ 可临时改用词单位；Shift+←/→ 始终逐字选择。</div>
      <div class="row"><label for="errorMode">待核对词标记</label><select id="errorMode" name="errorMode">
        <option value="normal"${value(config.errorMode, "normal")}>不标记</option>
        <option value="high"${value(config.errorMode, "high")}>红色标记不确定的词</option>
      </select></div>
      <div class="hint">开启后，输入栈会用红色标出可能需要替换或核对的词，并允许选定后再检查。选择“不标记”时只显示普通输入内容。</div>
      <div class="row"><label for="backspaceSuite">一次删除多少</label><select id="backspaceSuite" name="backspaceSuite">
        <option value="character"${value(config.backspaceSuite, "character")}>一个字符（Backspace / Delete）</option>
        <option value="token-boundary"${value(config.backspaceSuite, "token-boundary")}>一个词（Backspace / Delete）</option>
      </select></div>
      <div class="check-row">
        <input id="deletionFollowsMovement" name="deletionFollowsMovement" type="checkbox"${checked(config.deletionFollowsMovement)} />
        <label for="deletionFollowsMovement">删除和移动使用同一粒度<br><span class="check-hint">打开后，改变“移动粒度”也会同时改变一次删除的范围。关闭后，移动和删除分别由上面的选项控制。Ctrl+Backspace 或 Ctrl+Delete 会临时按相反的粒度删除。</span></label>
      </div>
      <div class="hint">快捷字符组和词库插件已移到左侧独立的全局视图，当前文件夹的设置不控制它们。</div>
    </div>
    <div class="group">
      <div class="check-row">
        <input id="entryReplaceEnabled" name="entryReplaceEnabled" type="checkbox"${checked(config.entryReplaceEnabled)} />
        <label for="entryReplaceEnabled">开始输入时替换光标所在的整个词<br><span class="check-hint">仅在“移动粒度”为词时生效：打开后，输入第一个字符就会替换整个词。默认关闭，避免误删。</span></label>
      </div>
      <div class="check-row">
        <input id="tailProtectionEnabled" name="tailProtectionEnabled" type="checkbox"${checked(config.tailProtectionEnabled)} />
        <label for="tailProtectionEnabled">保留旧版末尾四字的分词方式（兼容选项）<br><span class="check-hint">仅在需要兼容旧版显示时打开：末尾四个字会使用旧版淡紫虚线并把最后一个字单独分词。新用户建议保持关闭。</span></label>
      </div>
      <div class="check-row">
        <input id="implicitMatchesEnabled" name="implicitMatchesEnabled" type="checkbox"${checked(config.implicitMatchesEnabled)} />
        <label for="implicitMatchesEnabled">允许带下划线 _ 的词条自动替换<br><span class="check-hint">打开后，替换配置里以 _ 开头的词条不必放进气泡，输入对应拼音时也能使用。没有下划线的词条仍需拖进气泡栏才生效。</span></label>
      </div>
      <div class="check-row">
        <input id="highMissAutoReplaceEnabled" name="highMissAutoReplaceEnabled" type="checkbox"${checked(config.highMissAutoReplaceEnabled)} />
        <label for="highMissAutoReplaceEnabled">按空格完成输入时，自动采用第三排的建议词<br><span class="check-hint">打开后，快捷建议气泡放到第三排时，按空格结束当前输入会自动替换；按 Enter 写入不会自动替换。右键气泡可以撤销最近一次自动替换。</span></label>
      </div>
    </div>
    <button type="submit">保存设置</button>
    <button type="button" id="defaults" class="secondary">填回默认值（仍需保存）</button>
    <div id="status" role="status"></div>
  </form>
  <div class="note">本页保存当前位置的输入方式和显示设置。替换词条、候选和气泡颜色请在左侧“替换配置”中修改。保存后立即生效。</div>
  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();
      const form = document.getElementById("form");
      const status = document.getElementById("status");
      const defaults = ${defaults};
      const read = () => ({
        profile: document.getElementById("profile").value,
        editMode: document.getElementById("editMode").value,
        errorMode: document.getElementById("errorMode").value,
        backspaceSuite: document.getElementById("backspaceSuite").value,
        deletionFollowsMovement: document.getElementById("deletionFollowsMovement").checked,
        tailProtectionEnabled: document.getElementById("tailProtectionEnabled").checked,
        entryReplaceEnabled: document.getElementById("entryReplaceEnabled").checked,
        implicitMatchesEnabled: document.getElementById("implicitMatchesEnabled").checked,
        highMissAutoReplaceEnabled: document.getElementById("highMissAutoReplaceEnabled").checked,
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        status.textContent = "正在保存…";
        vscode.postMessage({ type: "save", config: read() });
      });
      document.getElementById("defaults").addEventListener("click", () => {
        document.getElementById("profile").value = defaults.profile;
        document.getElementById("editMode").value = defaults.editMode;
        document.getElementById("errorMode").value = defaults.errorMode;
        document.getElementById("backspaceSuite").value = defaults.backspaceSuite;
        document.getElementById("deletionFollowsMovement").checked = defaults.deletionFollowsMovement;
        document.getElementById("tailProtectionEnabled").checked = defaults.tailProtectionEnabled;
        document.getElementById("entryReplaceEnabled").checked = defaults.entryReplaceEnabled;
        document.getElementById("implicitMatchesEnabled").checked = defaults.implicitMatchesEnabled;
        document.getElementById("highMissAutoReplaceEnabled").checked = defaults.highMissAutoReplaceEnabled;
        status.textContent = "已填入默认值，请点击保存。";
      });
      window.addEventListener("message", (event) => {
        const message = event.data;
        if (message && message.type === "saved") {
          status.textContent = message.message || (message.ok ? "已保存" : "保存失败");
        }
      });
    })();
  </script>
</body>
</html>`;
  }
}
