import * as vscode from "vscode";

export interface BookmarkAdapterStatus {
  available: boolean;
  reason: string;
  extensionVersion?: string;
}

/**
 * Optional adapter boundary for the installed Bookmarks extension.
 *
 * We never read its storage as authoritative and never call broad clear/toggle
 * commands. alefragnani.bookmarks 14.x exposes interactive toggle/label prompts
 * and internal underscore commands; it has no public non-interactive labeled
 * add/update API. Therefore we honestly degrade instead of stealing or
 * deleting user bookmarks. A future verified public API can implement sync().
 */
export class BookmarksAdapter {
  private status: BookmarkAdapterStatus = { available: false, reason: "尚未探测" };

  async probe(): Promise<BookmarkAdapterStatus> {
    const extension = vscode.extensions.getExtension("alefragnani.bookmarks");
    if (!extension) {
      this.status = { available: false, reason: "未安装 Bookmarks，使用扩展自有左侧栏导航" };
      return this.status;
    }
    const version = String((extension.packageJSON as { version?: unknown }).version ?? "unknown");
    if (!extension.isActive) await extension.activate();
    // Only public contributed commands (no underscore-prefixed internals) are
    // considered. Those available commands are interactive and cannot set a
    // specific ⟦TS⟧ label silently/non-interactively for our anchors.
    const commands = await vscode.commands.getCommands(true);
    const publicBookmarkCommands = commands.filter((name) => name.startsWith("bookmarks."));
    const hasSilentLabeledWrite = publicBookmarkCommands.some((name) => /^(bookmarks\.)?(add|set|update|move|remove)Labeled(Bookmark)?$/i.test(name));
    this.status = hasSilentLabeledWrite
      ? { available: true, reason: "检测到可程序化维护标签的公开命令", extensionVersion: version }
      : { available: false, reason: `Bookmarks ${version} 仅提供交互式标签命令，无公开静默维护接口；降级为自有追踪栏，不改动任何书签`, extensionVersion: version };
    return this.status;
  }

  getStatus(): BookmarkAdapterStatus { return { ...this.status }; }

  /** Explicitly degraded: never touches user data or internal commands. */
  managedBookmarksSupported(): boolean { return this.status.available; }
}
