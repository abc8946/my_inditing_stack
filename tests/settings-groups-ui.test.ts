import { describe, expect, it, vi } from "vitest";
import { createDefaultShortcutGroups } from "../src/kernel/shortcutGroups";
vi.mock("vscode", () => ({}));
import { SettingsWebviewProvider } from "../src/extension/settingsWebviewProvider";
import { DEFAULT_WORKSPACE_UI_CONFIG } from "../src/extension/workspaceUiConfig";

describe("global shortcut group settings editor", () => {
  it("renders valid executable script with group editor and wires save-groups to the global store", async () => {
    const initial = createDefaultShortcutGroups();
    const saveGroups = vi.fn((state) => state);
    const provider = new SettingsWebviewProvider(() => ({ ...DEFAULT_WORKSPACE_UI_CONFIG }), () => true, () => initial, saveGroups);
    let html = "";
    let receive: ((message: unknown) => void) | undefined;
    const posted: unknown[] = [];
    provider.resolveWebviewView({
      webview: { cspSource: "test", options: {}, html: "", onDidReceiveMessage: (fn: (message: unknown) => void) => { receive = fn; return { dispose() {} }; }, postMessage: (message: unknown) => { posted.push(message); return Promise.resolve(true); } },
      onDidDispose: () => ({ dispose() {} }),
    } as never);
    html = (provider as unknown as { view: { webview: { html: string } } }).view.webview.html;
    expect(html).toContain('id="groups"');
    expect(html).toContain('id="saveGroups"');
    expect(html).not.toContain("data-quick-key");
    const scripts = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBe(1);
    expect(() => new Function(scripts[0]![1]!)).not.toThrow();
    expect(receive).toBeTypeOf("function");
    const state = { ...initial, groups: [...initial.groups, { id: "g-test", symbols: { ...initial.groups[0]!.symbols, "5": "自定义" } }] };
    receive!({ type: "save-groups", state });
    expect(saveGroups).toHaveBeenCalledWith(state);
    await Promise.resolve();
    expect(posted).toContainEqual({ type: "saved", ok: true, message: "已保存全局快捷字符组" });
  });
});
