import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import {
  DEFAULT_WORKSPACE_UI_CONFIG,
  WORKSPACE_UI_CONFIG_PATH,
  parseWorkspaceUiConfig,
  type WorkspaceUiConfig,
} from "./workspaceUiConfig";
import type { ShortcutGroupsState } from "../kernel/shortcutGroups";
import type { BundledLexiconPlugin } from "./lexiconPluginCatalog";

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
    private readonly getGroups?: () => ShortcutGroupsState,
    private readonly saveGroups?: (state: ShortcutGroupsState) => ShortcutGroupsState,
    private readonly getPlugins?: () => BundledLexiconPlugin[],
    private readonly setPluginEnabled?: (id: string, enabled: boolean) => boolean,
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
      const data = message as { type?: unknown; config?: unknown; state?: unknown };
      if (data.type === "save-groups") {
        const ok = Boolean(this.saveGroups?.(data.state as ShortcutGroupsState));
        void view.webview.postMessage({ type: "saved", ok, message: ok ? "已保存全局快捷字符组" : "无法保存全局快捷字符组。" });
        return;
      }
      if (data.type === "set-lexicon-plugin") {
        const plugin = data as unknown as { id?: unknown; enabled?: unknown };
        const ok = typeof plugin.id === "string" && typeof plugin.enabled === "boolean" && Boolean(this.setPluginEnabled?.(plugin.id, plugin.enabled));
        void view.webview.postMessage({ type: "saved", ok, message: ok ? "已更新词库插件启用状态" : "无法更新词库插件。" });
        return;
      }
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
    const groupState = JSON.stringify(this.getGroups?.() ?? null);
    const pluginRows = (this.getPlugins?.() ?? []).map((plugin) => `<div class="check-row plugin-row"><input type="checkbox" id="plugin-${esc(plugin.manifest.id)}" data-plugin-toggle="${esc(plugin.manifest.id)}"${plugin.enabled ? " checked" : ""}${plugin.archivePresent ? "" : " disabled"} /><label for="plugin-${esc(plugin.manifest.id)}"><strong>${esc(plugin.manifest.title)}</strong> · ${esc(plugin.manifest.version)} <span class="check-hint">${esc(plugin.manifest.license)} · 固定提交 ${esc(plugin.manifest.commit.slice(0, 12))} · ${plugin.archivePresent ? "随包内置，启用后按需读取" : "归档未随包提供"}${plugin.enabled ? " · 已启用" : " · 默认停用"}</span></label></div>`).join("");
    const pluginSection = pluginRows ? `<div class="group"><strong>可选词库插件</strong><div class="hint">保持上游固定版本原样归档，不执行其中 Lua。启用只影响当前全局偏好；停用后该插件不再贡献候选或排序。</div>${pluginRows}<div class="hint">许可证与归属见随包 third-party-notices 和资源目录 pack.json。</div></div>` : "";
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
  .chips { display:flex; flex-wrap:wrap; gap:5px; margin:6px 0; }
  .chip { width:auto; margin:0; padding:3px 8px; border:1px solid #8f84dd; border-radius:10px; background:rgba(128,112,214,.14); color:#ddd6ff; font:11px inherit; }
  .chip.on { background:rgba(128,112,214,.46); border-color:#ece8ff; color:#fff; }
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
  <h2>文本创作输入栈 · 工作区设置</h2>
  <div class="path">${esc(WORKSPACE_UI_CONFIG_PATH)}</div>
  <form id="form">
    <div class="group">
      <div class="row"><label for="profile">界面布局</label><select id="profile" name="profile">
        <option value="novice"${value(config.profile, "novice")}>新手模式</option>
        <option value="novice-full"${value(config.profile, "novice-full")}>新手完整模式</option>
        <option value="advanced"${value(config.profile, "advanced")}>进阶模式</option>
      </select></div>
      <div class="hint">修改后立即生效，也会同步到输入栈里的布局切换按钮。</div>
      <div class="row"><label for="editMode">移动粒度</label><select id="editMode" name="editMode">
        <option value="character"${value(config.editMode, "character")}>字符（按单字移动）</option>
        <option value="token"${value(config.editMode, "token")}>Token（按词移动）</option>
      </select></div>
      <div class="hint">Ctrl+←/→ 临时切换移动单位；Shift+←/→ 始终按字符选择。</div>
      <div class="row"><label for="errorMode">错误模式</label><select id="errorMode" name="errorMode">
        <option value="normal"${value(config.errorMode, "normal")}>普通模式</option>
        <option value="high"${value(config.errorMode, "high")}>高谬模式（红色）</option>
      </select></div>
      <div class="hint">高谬模式用红色标出待检查的文字；普通模式不显示。</div>
      <div class="row"><label for="backspaceSuite">删除粒度</label><select id="backspaceSuite" name="backspaceSuite">
        <option value="character"${value(config.backspaceSuite, "character")}>字符（Backspace / Delete）</option>
        <option value="token-boundary"${value(config.backspaceSuite, "token-boundary")}>Token（Backspace / Delete）</option>
      </select></div>
      <div class="check-row">
        <input id="deletionFollowsMovement" name="deletionFollowsMovement" type="checkbox"${checked(config.deletionFollowsMovement)} />
        <label for="deletionFollowsMovement">删除粒度跟随移动粒度（默认联动）<br><span class="check-hint">开启时 F2 / 字符·Token 同时改变移动和删除；关闭后用上面的删除粒度，二者互不影响。Ctrl+Backspace/Delete 始终临时反转当前删除粒度。</span></label>
      </div>
      <div class="hint">界面、编辑与删除偏好目前仍保存在工作区配置；快捷字符组已使用全局配置。</div>
    </div>
    <div class="group" id="groups">
      <strong>快捷字符组（全局）</strong>
      <div class="hint">每组是一套完整的 Ctrl+5…= 映射。仅启用的组生成气泡并参与 Ctrl+↑↓ 队列；停用组在靛蓝文件夹里以 x 占位。gid 不保存，按气泡栏顺序动态计算。</div>
      <div class="chips" id="groupTabs"></div>
      <div class="hint" id="groupMeta"></div>
      <div id="groupRows"></div>
      <div class="row"><button type="button" id="addGroup" class="secondary">＋ 新建组</button><button type="button" id="copyGroup" class="secondary">复制当前组</button></div>
      <div class="row"><button type="button" id="resetGroup" class="secondary">恢复本组内置默认</button><button type="button" id="removeGroup" class="secondary">删除当前组</button></div>
      <button type="button" id="saveGroups">保存快捷字符组</button>
    </div>
    ${pluginSection}
    <div class="group">
      <div class="check-row">
        <input id="entryReplaceEnabled" name="entryReplaceEnabled" type="checkbox"${checked(config.entryReplaceEnabled)} />
        <label for="entryReplaceEnabled">Token 模式输入时替换当前 token<br><span class="check-hint">开启后在 Token 模式的首个输入会替换整个 token；默认关闭，更安全。</span></label>
      </div>
      <div class="check-row">
        <input id="tailProtectionEnabled" name="tailProtectionEnabled" type="checkbox"${checked(config.tailProtectionEnabled)} />
        <label for="tailProtectionEnabled">旧版末尾四字保护（兼容开关，默认关闭）<br><span class="check-hint">仅用于需要旧版淡紫虚线与末尾单字 Token 的用户；默认按完整词语着色和分词。</span></label>
      </div>
      <div class="check-row">
        <input id="implicitMatchesEnabled" name="implicitMatchesEnabled" type="checkbox"${checked(config.implicitMatchesEnabled)} />
        <label for="implicitMatchesEnabled">允许隐式匹配项生效<br><span class="check-hint">默认打开。替换配置中带 _ 的条目可以不上屏也生效；不带 _ 的显式条目仍需放到气泡。</span></label>
      </div>
      <div class="check-row">
        <input id="highMissAutoReplaceEnabled" name="highMissAutoReplaceEnabled" type="checkbox"${checked(config.highMissAutoReplaceEnabled)} />
        <label for="highMissAutoReplaceEnabled">高谬窗口正常结束时自动替换<br><span class="check-hint">默认打开。仅进阶模式第三行气泡参与；Space 正常结束触发，Enter 不触发；右键气泡可撤销最近一次。</span></label>
      </div>
    </div>
    <button type="submit">保存设置</button>
    <button type="button" id="defaults" class="secondary">恢复默认值（仍需保存）</button>
    <div id="status" role="status"></div>
  </form>
  <div class="note">替换词条、候选和气泡颜色在左侧「替换配置」中编辑；本页只管理输入方式和显示。保存后立即生效。</div>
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
      // Global shortcut-group editor. Keeps one complete Ctrl+5…= map per group.
      const keys = ["5","6","7","8","9","0","-","="];
      const builtin = ${JSON.stringify(DEFAULT_WORKSPACE_UI_CONFIG.quickSymbols)};
      const originalGroups = ${groupState};
      let groupsState = originalGroups ? JSON.parse(JSON.stringify(originalGroups)) : null;
      let editingId = groupsState ? (groupsState.groups.find((g) => g.id === groupsState.activeId)?.id ?? groupsState.groups[0].id) : null;
      const tabs = document.getElementById("groupTabs"), rows = document.getElementById("groupRows"), meta = document.getElementById("groupMeta");
      const makeId = () => "g-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
      function drawGroups() {
        if (!groupsState) { tabs.textContent = "全局存储不可用"; return; }
        if (!groupsState.groups.some((g) => g.id === editingId)) editingId = groupsState.groups[0]?.id ?? null;
        tabs.replaceChildren(...groupsState.groups.map((g) => { const b = document.createElement("button"); b.type="button"; b.className="chip"+(g.id===editingId?" on":""); b.textContent=g.id===editingId?("编辑："+(groupsState.groups.findIndex(x=>x.id===g.id)+1)):("组 "+(groupsState.groups.findIndex(x=>x.id===g.id)+1)); b.onclick=()=>{editingId=g.id;drawGroups();}; return b; }));
        const g = groupsState.groups.find((x) => x.id === editingId); rows.replaceChildren();
        if (!g) { meta.textContent = "暂无组，点击新建组。"; return; }
        const p = groupsState.placements[g.id];
        meta.textContent = (p?.enabled ? "已启用 · gid 按气泡栏顺序动态计算" : "已停用 · 在靛蓝文件夹中显示 x，未分配 gid") + " · 第一项标签：" + (keys.map((k)=>g.symbols[k]).find((v)=>v) || "空白组");
        for (const key of keys) { const row=document.createElement("div"); row.className="row quick-row"; const label=document.createElement("label"); label.textContent="Ctrl+"+key; const input=document.createElement("input"); input.type="text"; input.value=g.symbols[key]??""; input.autocomplete="off"; input.spellcheck=false; input.oninput=()=>{g.symbols[key]=input.value; const active=g.id===editingId; drawMetaOnly(g); if(active) refreshTabLabel();}; row.append(label,input); rows.append(row); }
      }
      function refreshTabLabel(){ const g=groupsState.groups.find(x=>x.id===editingId); const label=keys.map(k=>g.symbols[k]).find(v=>v)||"空白组"; meta.textContent=(groupsState.placements[g.id]?.enabled?"已启用 · gid 动态计算":"已停用 · x 占位，无 gid")+" · 第一项标签："+label; }
      function drawMetaOnly(g){ refreshTabLabel(); }
      document.getElementById("addGroup").onclick=()=>{ if(!groupsState)return; const id=makeId(); groupsState.groups.push({id,symbols:{...builtin}}); groupsState.placements[id]={enabled:false,row:0,x:8,color:"#a39ae3"}; editingId=id; drawGroups(); };
      document.getElementById("copyGroup").onclick=()=>{ if(!groupsState)return; const g=groupsState.groups.find(x=>x.id===editingId); if(!g)return; const id=makeId(); groupsState.groups.push({id,symbols:{...g.symbols}}); groupsState.placements[id]={enabled:false,row:0,x:8,color:"#a39ae3"}; editingId=id; drawGroups(); };
      document.getElementById("resetGroup").onclick=()=>{ const g=groupsState?.groups.find(x=>x.id===editingId); if(!g)return; g.symbols={...builtin}; drawGroups(); };
      document.getElementById("removeGroup").onclick=()=>{ if(!groupsState||groupsState.groups.length<=1)return; const i=groupsState.groups.findIndex(x=>x.id===editingId); if(i<0)return; const [removed]=groupsState.groups.splice(i,1); delete groupsState.placements[removed.id]; if(groupsState.activeId===removed.id) groupsState.activeId=groupsState.groups.find(x=>groupsState.placements[x.id]?.enabled)?.id??null; editingId=groupsState.groups[Math.max(0,i-1)].id; drawGroups(); };
      document.getElementById("saveGroups").onclick=()=>{ if(!groupsState)return; status.textContent="正在保存全局字符组…"; vscode.postMessage({type:"save-groups",state:groupsState}); };
      drawGroups();
      for (const input of document.querySelectorAll("[data-plugin-toggle]")) input.addEventListener("change", () => { status.textContent = "正在更新词库插件…"; vscode.postMessage({ type: "set-lexicon-plugin", id: input.dataset.pluginToggle, enabled: input.checked }); });
    })();
  </script>
</body>
</html>`;
  }
}
