import { describe, expect, it, vi } from "vitest";
import { createDefaultShortcutGroups } from "../src/kernel/shortcutGroups";
vi.mock("vscode", () => ({}));
import { LexiconPluginsViewProvider, ShortcutGroupsViewProvider } from "../src/extension/globalSettingsViews";
import type { BundledLexiconPlugin } from "../src/extension/lexiconPluginCatalog";

function mount(provider: { resolveWebviewView(view: unknown): void }) {
  let receive: ((message: unknown) => void) | undefined; const posted: unknown[] = [];
  provider.resolveWebviewView({ webview: { cspSource: "test", options: {}, html: "", onDidReceiveMessage: (fn: (message: unknown) => void) => { receive = fn; return { dispose() {} }; }, postMessage: (message: unknown) => { posted.push(message); return Promise.resolve(true); } }, onDidDispose: () => ({ dispose() {} }) });
  const html = (provider as unknown as { view: { webview: { html: string } } }).view.webview.html;
  return { html, receive: receive!, posted };
}
function scriptOf(html: string): string { const scripts = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)]; expect(scripts.length).toBe(1); return scripts[0]![1]!; }

describe("root-level global settings views", () => {
  it("shortcut groups live in their own global view with executable editor and save callback", async () => {
    const initial = createDefaultShortcutGroups(); const save = vi.fn((state) => state); const notify = vi.fn();
    const provider = new ShortcutGroupsViewProvider(() => initial, save, notify);
    const { html, receive, posted } = mount(provider);
    expect(html).toContain("快捷字符组"); expect(html).toContain('id="groups"'.replace("groups", "groupRows")); expect(html).toContain('id="saveGroups"');
    expect(html).toContain("globalStorage/shortcut-groups.json"); expect(html).not.toContain("profile"); expect(html).not.toContain('id="saveGroups" data-workspace');
    expect(() => new Function(scriptOf(html))).not.toThrow();
    const state = { ...initial, groups: [...initial.groups, { id: "g-test", symbols: { ...initial.groups[0]!.symbols, "5": "自定义" } }] };
    receive({ type: "save-groups", state });
    expect(save).toHaveBeenCalledWith(state); expect(notify).toHaveBeenCalledTimes(1); await Promise.resolve();
    expect(posted).toContainEqual({ type: "saved", ok: true, message: `已保存全局快捷字符组：${state.groups.length} 组` });
  });
  it("plugins live in their own root view, show pinned metadata and persist toggle", async () => {
    const manifest = { schema: 1, id: "rime-ice", title: "雾凇拼音（雾凇词库）", kind: "general-lexicon", version: "1b6b7d8", upstream: "https://github.com/iDvel/rime-ice", commit: "1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9", archive: "upstream.tar.gz", archiveBytes: 100, archiveSha256: "a".repeat(64), license: "GPL-3.0-only", bundled: true, enabledByDefault: false, adapter: "rime-ice-v1", sourceUnmodified: true, runtimeBoundary: "只读纯文本词表，不执行 Lua。" } as const;
    let plugin: BundledLexiconPlugin = { manifest: manifest as never, enabled: false, archivePath: "x", archivePresent: true };
    const set = vi.fn((_id: string, enabled: boolean) => { plugin = { ...plugin, enabled }; return true; });
    const provider = new LexiconPluginsViewProvider(() => [plugin], set);
    const { html, receive, posted } = mount(provider);
    expect(html).toContain("词库插件"); expect(html).toContain('data-plugin-toggle="rime-ice"'); expect(html).toContain("默认停用"); expect(html).not.toContain("profile");
    expect(() => new Function(scriptOf(html))).not.toThrow();
    receive({ type: "set-lexicon-plugin", id: "rime-ice", enabled: true });
    expect(set).toHaveBeenCalledWith("rime-ice", true); await Promise.resolve();
    expect(posted[0]).toMatchObject({ type: "saved", ok: true }); expect((provider as unknown as { view: { webview: { html: string } } }).view.webview.html).toContain("已启用");
  });
});
