import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const loaderUrl = pathToFileURL(join(process.cwd(), "scripts/load-shortcut-group-contributions.mjs")).href;
const temp = mkdtempSync(join(tmpdir(), "shortcut-contrib-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const valid = (id: string, name: string, extra = {}) => ({ schema: 1, id, name, symbols: { "5": "α", "6": "β", "7": "", "8": "", "9": "", "0": "", "-": "", "=": "" }, ...extra });
async function mod() { return import(loaderUrl); }
describe("low-code PR shortcut-group loader", () => {
  it("generated catalog is current and contains the named built-in presets from JSON", () => {
    const result = spawnSync(process.execPath, ["scripts/load-shortcut-group-contributions.mjs", "--check"], { encoding: "utf8" });
    expect(result.status).toBe(0); expect(result.stdout).toContain("5 contributions");
    const generated = readFileSync("src/kernel/builtinShortcutGroups.generated.ts", "utf8");
    expect(generated).toContain('name: "开心庆祝"'); expect(generated).toContain('"5":"ヽ');
  });
  it("accepts a valid contribution without code edits and rejects bad keys, names, ids and default-enabled overrides", async () => {
    const { validateContribution } = await mod();
    expect(validateContribution(valid("my-symbols", "我的符号组"))).toMatchObject({ errors: [], value: { id: "my-symbols", name: "我的符号组", enabled: false } });
    expect(validateContribution(valid("x", "名")).errors).toContain("id must be 3–48 lowercase letters/digits/hyphens");
    expect(validateContribution(valid("my-symbols", "x".repeat(41))).errors[0]).toContain("name must be");
    expect(validateContribution(valid("my-symbols", "组", { enabledByDefault: true })).errors).toContain("only the reserved default group may be enabled by default");
    expect(validateContribution(valid("my-symbols", "组", { symbols: { "5": "a" } })).errors).toContain("missing shortcut key 6");
    expect(validateContribution(valid("my-symbols", "组", { symbols: { ...valid("my", "x").symbols, "x": "bad" } })).errors).toContain("unknown shortcut key x");
    expect(validateContribution(valid("my-symbols", "组", { symbols: { ...valid("my", "x").symbols, "5": "a\nb" } })).errors[0]).toContain("single-line");
  });
  it("sorts default first then order/id, detects duplicate ids and requires a default contribution", async () => {
    const { loadContributions } = await mod();
    const dir = join(temp, "groups"); const { mkdirSync } = await import("node:fs"); mkdirSync(dir);
    writeFileSync(join(dir, "z.json"), JSON.stringify(valid("zeta", "Z", { order: 2 })));
    writeFileSync(join(dir, "b.json"), JSON.stringify(valid("beta", "B", { order: 1 })));
    expect(loadContributions(dir).errors).toContain("reserved default group contribution is required");
    writeFileSync(join(dir, "a.json"), JSON.stringify(valid("default", "默认", { enabledByDefault: true })));
    writeFileSync(join(dir, "dup.json"), JSON.stringify(valid("beta", "重复")));
    const loaded = loadContributions(dir);
    expect(loaded.groups.map((g: { id: string }) => g.id)).toEqual(["default", "beta", "zeta"]);
    expect(loaded.errors.some((e: string) => e.includes("duplicate id beta"))).toBe(true);
  });
});
