import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const output = `artifacts/${pkg.publisher}.${pkg.name}-${pkg.version}.vsix`;

mkdirSync(resolve(root, "artifacts"), { recursive: true });

// The extension host and webview bundles already contain all runtime code.
// --no-dependencies keeps vsce from walking pnpm's symlinked node_modules.
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const result = spawnSync(
  pnpm,
  ["dlx", "@vscode/vsce", "package", "--no-dependencies", "--out", output],
  { cwd: root, stdio: "inherit", shell: process.platform === "win32" },
);

if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
