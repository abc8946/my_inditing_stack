import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { TrackingAnchor } from "../tracking/store";
import type { TrackingService } from "./trackingService";

export const TRACKING_VIEW_ID = "textCreationInputStack.trackingView";
const STATE_LABEL: Record<number, string> = { 1: "可信", 2: "基本可信", 3: "弱候选", 4: "失联" };

function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}
function fileLabel(uri: string): string {
  try { const path = vscode.Uri.parse(uri).fsPath; return path.split(/[\\/]/).filter(Boolean).at(-1) ?? uri; } catch { return uri; }
}

/** Unified left-sidebar view for every R group and C correction. */
export class TrackingWebviewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | null = null;
  private readonly disposables: vscode.Disposable[] = [];
  constructor(private readonly tracking: TrackingService) {
    this.disposables.push(tracking.onDidChange(() => this.refresh()));
  }
  dispose(): void { for (const d of this.disposables) d.dispose(); this.disposables.length = 0; this.view = null; }
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.onDidReceiveMessage(async (message: { type?: string; id?: string }) => {
      if (message.type === "confirm" && message.id) {
        const ok = this.tracking.confirmAnchor(message.id);
        if (!ok) void vscode.window.showWarningMessage("文本创作输入栈：当前文档中没有可确认的候选位置。");
      } else if (message.type === "reveal" && message.id) {
        await this.tracking.revealAnchor(message.id);
      }
      this.refresh();
    });
    this.refresh();
  }
  private refresh(): void { if (this.view) this.view.webview.html = this.html(this.view.webview); }
  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString("hex");
    const csp = ["default-src 'none'", `style-src ${webview.cspSource} 'unsafe-inline'`, `script-src 'nonce-${nonce}'`].join("; ");
    const anchors = [...this.tracking.store.snapshot().anchors].sort((a, b) => a.documentUri.localeCompare(b.documentUri) || a.baselineLine - b.baselineLine);
    const labelsByUri = new Map<string, Map<string, string>>();
    for (const document of vscode.workspace.textDocuments) {
      if (anchors.some((a) => a.documentUri === document.uri.toString() && a.kind === "correct")) {
        labelsByUri.set(document.uri.toString(), this.tracking.correctionLabels(document));
      }
    }
    const groups = new Map<string, TrackingAnchor[]>();
    for (const anchor of anchors) { const list = groups.get(anchor.documentUri) ?? []; list.push(anchor); groups.set(anchor.documentUri, list); }
    const sections = [...groups.entries()].map(([uri, items]) => {
      const rows = items.map((a) => {
        const dynamic = labelsByUri.get(uri)?.get(a.id);
        const label = a.kind === "track"
          ? `R · ${a.indexValue ?? ""} · ${a.expectedMemberCount ?? 0} 处`
          : `C · ${dynamic ?? a.customName ?? `第${a.baselineLine}行`} · 第${a.baselineLine}行`;
        const detail = a.state === 4
          ? `原第${a.createdLine}行 ${a.raw}；${a.reasons.join("；") || "无可用证据"}。请用查找＆替换人工处理。`
          : a.reasons.join("；") || (a.bookmarkConflict ? "该行已有用户书签，停止自动维护。" : "上下文与证据正常");
        return `<div class="item s${a.state}"><div class="line" title="${esc(detail)}"><span class="state">${a.state} ${STATE_LABEL[a.state]}</span><span class="main">${esc(label)}</span><span class="score">${a.score}分</span></div><div class="why" title="${esc(detail)}">${esc(detail)}</div><div class="acts"><button data-act="reveal" data-id="${esc(a.id)}">定位</button>${a.state !== 1 && !a.bookmarkConflict ? `<button data-act="confirm" data-id="${esc(a.id)}">确认此候选</button>` : ""}</div></div>`;
      }).join("");
      return `<section><h3 title="${esc(uri)}">${esc(fileLabel(uri))} <small>${items.length} 条</small></h3>${rows}</section>`;
    }).join("");
    const body = sections || `<div class="empty">尚无追踪条目。<br>在输入栈键入 ￥R@索引@ 或 ￥C@名称@，出栈后在这里统一查看。</div>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
*{box-sizing:border-box}body{margin:0;padding:8px;color:#d5d7de;background:transparent;font:12px/1.45 system-ui,"Microsoft YaHei UI",sans-serif}header h2{margin:0 0 2px;font-size:13px;color:#f0dd9a}.hint{color:#8e929e;font-size:10px;margin-bottom:8px}section{margin:0 0 10px}h3{margin:0 0 4px;padding-bottom:3px;border-bottom:1px solid #343640;font-size:12px;color:#c7cad2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}h3 small{color:#858a98;font-weight:400}.item{border:1px solid #343640;border-left:3px solid #777;border-radius:5px;padding:5px 6px;margin:5px 0;background:rgba(255,255,255,.025)}.item.s1{border-left-color:#73c991}.item.s2{border-left-color:#e2c56b}.item.s3{border-left-color:#e59b55}.item.s4{border-left-color:#ef6b73}.line{display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden}.state,.score{flex:none;font-size:10px}.main{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.score{color:#aeb3c1}.s1 .state{color:#73c991}.s2 .state{color:#e2c56b}.s3 .state{color:#e59b55}.s4 .state{color:#ef6b73}.why{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#8e929e;font-size:10px;margin-top:2px}.acts{display:flex;gap:5px;margin-top:4px}.acts button{cursor:pointer;border:1px solid #424654;border-radius:4px;background:#20222a;color:#c7cad2;font-size:10px;padding:2px 7px}.acts button:hover{border-color:#bfa34e;color:#f0dd9a}.empty{color:#8e929e;padding:16px 4px;line-height:1.8}
</style></head><body><header><h2>追踪条目</h2><div class="hint">仅状态1可信且自动维护；其余只提示，不自动改书签。</div><div class="hint">${esc(this.tracking.bookmarkNote)}</div></header>${body}<script nonce="${nonce}">const vscode=acquireVsCodeApi();document.addEventListener("click",e=>{const b=e.target.closest("button[data-act]");if(b)vscode.postMessage({type:b.dataset.act,id:b.dataset.id});});</script></body></html>`;
  }
}
