import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_WORKSPACE_UI_CONFIG,
  WORKSPACE_UI_CONFIG_PATH,
  loadWorkspaceUiConfig,
  parseWorkspaceUiConfig,
  saveWorkspaceUiProfile,
} from "../src/extension/workspaceUiConfig";
import { DEFAULT_QUICK_SYMBOLS } from "../src/kernel/quickSymbols";

const tempDirectories: string[] = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("V12 workspace UI config", () => {
  it("defaults to novice + character mode + ordinary editing + character Backspace", () => {
    expect(DEFAULT_WORKSPACE_UI_CONFIG).toEqual({
      profile: "novice",
      editMode: "character",
      errorMode: "normal",
      backspaceSuite: "character",
      deletionFollowsMovement: true,
      tailProtectionEnabled: false,
      entryReplaceEnabled: false,
      pinnedAliases: [],
      aliasDefaults: {},
      bubbleLayout: {},
      implicitMatchesEnabled: true,
      highMissAutoReplaceEnabled: true,
      quickSymbols: DEFAULT_QUICK_SYMBOLS,
      quickSymbolCustomKeys: [],
      bubblePanelInitialized: false,
    });
    expect(parseWorkspaceUiConfig(null)).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);
    expect(parseWorkspaceUiConfig("bad")).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);
  });

  it("migrates legacy guided novice to novice-full, keeps explicit three-mode profiles, and saves the new novice as simple", () => {
    expect(parseWorkspaceUiConfig({ profile: "novice" }).profile).toBe("novice-full");
    expect(parseWorkspaceUiConfig({ profile: "novice", profileVersion: 2 }).profile).toBe("novice");
    expect(parseWorkspaceUiConfig({ profile: "novice-full" }).profile).toBe("novice-full");
    expect(parseWorkspaceUiConfig({ profile: "advanced" }).profile).toBe("advanced");
    const folder = mkdtempSync(join(tmpdir(), "input-stack-three-mode-"));
    tempDirectories.push(folder);
    expect(saveWorkspaceUiProfile(folder, "novice")).toBe(true);
    const saved = JSON.parse(readFileSync(join(folder, WORKSPACE_UI_CONFIG_PATH), "utf8"));
    expect(saved).toMatchObject({ profile: "novice", profileVersion: 2 });
    expect(loadWorkspaceUiConfig(folder).profile).toBe("novice");
    expect(saveWorkspaceUiProfile(folder, "novice-full")).toBe(true);
    expect(loadWorkspaceUiConfig(folder).profile).toBe("novice-full");
  });

  it("reads flat V12 fields and ignores invalid values", () => {
    expect(
      parseWorkspaceUiConfig({
        profile: "advanced",
        editMode: "token",
        errorMode: "high",
        backspaceSuite: "token-boundary",
        deletionFollowsMovement: false,
        tailProtectionEnabled: true,
        backspaceInverted: true,
        entryReplaceEnabled: true,
        y1Enabled: true,
        pinnedAliases: ["ta", "custom"],
        aliasDefaults: { ta: "她", custom: "词" },
        bubbleLayout: { "alias:他": { row: 0, x: 12, color: "#e8c84b" } },
        implicitMatchesEnabled: false,
        highMissAutoReplaceEnabled: false,
        quickSymbols: { "5": "颜文字", "=": "￥A" },
        bubblePanelInitialized: true,
        unknown: "ignored",
      }),
    ).toEqual({
      profile: "advanced",
      editMode: "token",
      errorMode: "high",
      backspaceSuite: "token-boundary",
      deletionFollowsMovement: false,
      tailProtectionEnabled: true,
      entryReplaceEnabled: true,
      pinnedAliases: ["ta", "custom"],
      aliasDefaults: { ta: "她", custom: "词" },
      bubbleLayout: { "alias:他": { row: 0, x: 12, color: "#e8c84b" } },
      implicitMatchesEnabled: false,
      highMissAutoReplaceEnabled: false,
      quickSymbols: { ...DEFAULT_QUICK_SYMBOLS, "5": "颜文字", "=": "￥A" },
      quickSymbolCustomKeys: ["5", "="],
      bubblePanelInitialized: true,
    });

    expect(
      parseWorkspaceUiConfig({
        profile: "nonsense",
        editMode: "nonsense",
        errorMode: 1,
        backspaceSuite: "range-overwrite",
      }),
    ).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);
  });

  it("supports a recommended block with flat overrides", () => {
    expect(
      parseWorkspaceUiConfig({
        recommended: {
          profile: "advanced",
          editMode: "token",
          errorMode: "high",
          entryReplaceEnabled: true,
        },
        profile: "novice",
        entryReplaceEnabled: false,
      }),
    ).toMatchObject({
      profile: "novice-full",
      editMode: "token",
      errorMode: "high",
      entryReplaceEnabled: false,
    });
  });

  it("loads from .vscode/text-creation-input-stack.json and falls back when absent/broken", () => {
    const folder = mkdtempSync(join(tmpdir(), "input-stack-ui-config-"));
    tempDirectories.push(folder);
    expect(loadWorkspaceUiConfig(folder)).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);

    mkdirSync(join(folder, ".vscode"), { recursive: true });
    const path = join(folder, WORKSPACE_UI_CONFIG_PATH);
    writeFileSync(path, JSON.stringify({ profile: "advanced" }), "utf8");
    expect(loadWorkspaceUiConfig(folder).profile).toBe("advanced");

    writeFileSync(path, "{not-json", "utf8");
    expect(loadWorkspaceUiConfig(folder)).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);
    expect(loadWorkspaceUiConfig(undefined)).toEqual(DEFAULT_WORKSPACE_UI_CONFIG);
  });

  it("persists the chosen profile while preserving existing fields", () => {
    const folder = mkdtempSync(join(tmpdir(), "input-stack-ui-config-save-"));
    tempDirectories.push(folder);
    const path = join(folder, WORKSPACE_UI_CONFIG_PATH);
    mkdirSync(join(folder, ".vscode"), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({ editMode: "token", backspaceInverted: true, custom: 1 }),
      "utf8",
    );
    expect(saveWorkspaceUiProfile(folder, "advanced")).toBe(true);
    expect(loadWorkspaceUiConfig(folder)).toMatchObject({
      profile: "advanced",
      editMode: "token",
      deletionFollowsMovement: false,
      backspaceSuite: "character",
    });
    expect(JSON.parse(readFileSync(path, "utf8")).custom).toBe(1);
    expect(saveWorkspaceUiProfile(folder, "novice")).toBe(true);
    expect(loadWorkspaceUiConfig(folder).profile).toBe("novice");
    expect(saveWorkspaceUiProfile(undefined, "advanced")).toBe(false);
  });
});
