import * as fs from "node:fs";
import * as path from "node:path";
import { createDefaultShortcutGroups, normalizeShortcutGroups, type ShortcutGroupsState } from "../kernel/shortcutGroups";

export const SHORTCUT_GROUPS_FILE = "shortcut-groups.json";

/** Global shortcut character groups. Missing/corrupt data is seeded once with the built-in group. */
export class ShortcutGroupsStore {
  private state: ShortcutGroupsState;
  constructor(readonly filePath: string) { this.state = this.load(); }
  snapshot(): ShortcutGroupsState { return normalizeShortcutGroups(this.state); }
  private load(): ShortcutGroupsState {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return normalizeShortcutGroups(raw);
    } catch { return createDefaultShortcutGroups(); }
  }
  save(next: unknown): ShortcutGroupsState {
    this.state = normalizeShortcutGroups(next);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    try { fs.renameSync(temp, this.filePath); }
    catch { fs.writeFileSync(this.filePath, `${JSON.stringify(this.state, null, 2)}\n`, "utf8"); try { fs.unlinkSync(temp); } catch { /* best effort */ } }
    return this.snapshot();
  }
}
