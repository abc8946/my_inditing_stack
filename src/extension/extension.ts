import * as vscode from "vscode";
import * as path from "node:path";
import { InputStackSession, StateRuntime } from "../kernel";
import { FormalSessionHost } from "./formalSessionHost";
import {
  FORMAL_VIEW_ID,
  FormalWebviewViewProvider,
  type FormalViewHost,
} from "./formalWebviewProvider";
import {
  CONFIG_SECTION,
  ReplacementConfigLoader,
  type ConfigurableSession,
} from "./replacementConfigLoader";
import { StateSessionHost } from "./stateSessionHost";
import { TrackingService } from "./trackingService";
import { TrackingWebviewProvider, TRACKING_VIEW_ID } from "./trackingWebviewProvider";
import { BookmarksAdapter } from "./bookmarksAdapter";
import { TargetEditorTracker } from "./targetEditorTracker";
import {
  WORKSPACE_UI_CONFIG_PATH,
  loadWorkspaceUiConfig,
  saveWorkspaceAliasState,
  saveWorkspaceBubbleState,
  saveWorkspaceUiConfig,
  saveWorkspaceUiProfile,
  type UiProfile,
} from "./workspaceUiConfig";
import { SettingsWebviewProvider } from "./settingsWebviewProvider";
import { ShortcutGroupsStore } from "./shortcutGroupsStore";
import { GlobalPreferencesStore } from "./globalPreferences";
import { loadBundledLexiconPlugins } from "./lexiconPluginCatalog";
import { LexiconPluginRegistry } from "../lexiconPlugins/registry";
import { RimeIceLexiconProvider } from "./rimeIceProvider";
import { deriveExperimentalTones } from "../quickSuggestions/rimeLexicon";
import { LexiconPluginsViewProvider, ShortcutGroupsViewProvider } from "./globalSettingsViews";
import { ReplacementSettingsProvider } from "./replacementSettingsProvider";
import {
  readReplacementEditFile,
  resolveReplacementConfigFilePath,
  setReplacementEntryEnabled,
  writeReplacementEditFile,
} from "./replacementConfigEditor";

export const OPEN_FORMAL_COMMAND = "textCreationInputStack.open";
export const OPEN_FORMAL_ENGLISH_COMMAND = "textCreationInputStack.openEnglish";
export const OPEN_SETTINGS_COMMAND = "textCreationInputStack.openSettings";
export const SETTINGS_VIEW_ID = "textCreationInputStack.settingsView";
export const REPLACEMENT_VIEW_ID = "textCreationInputStack.replacementView";

export type KernelChoice = "legacy" | "next";

/** API returned from activate() for extension-host smoke tests. */
export interface ExtensionSmokeApi {
  kernel: KernelChoice;
  host: FormalSessionHost | StateSessionHost;
  targetTracker: TargetEditorTracker;
  tracking: TrackingService;
  configLoader: ReplacementConfigLoader;
  stateCardPath?: string;
  session?: InputStackSession;
  runtime?: StateRuntime;
}

function resolveStateCardPath(): string | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0];
  const configured = vscode.workspace
    .getConfiguration(CONFIG_SECTION, folder?.uri)
    .get<string>("stateCardPath", ".vscode/text-input-stack-state.jsonl")
    .trim();
  // StateSessionHost resolves relative paths against the workspace folder, the
  // active document folder, or process.cwd() at write time.
  return configured.length > 0 ? configured : undefined;
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<ExtensionSmokeApi> {
  const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const configured = configuration.get<string>("kernel", "next");
  const kernel: KernelChoice = configured === "next" ? "next" : "legacy";

  const targetTracker = new TargetEditorTracker();
  const tracking = new TrackingService(context);
  const trackingProvider = new TrackingWebviewProvider(tracking);
  void new BookmarksAdapter().probe().then((status) => tracking.setBookmarkNote(status.reason));
  let host: FormalSessionHost | StateSessionHost;
  let configurable: ConfigurableSession;
  let session: InputStackSession | undefined;
  let runtime: StateRuntime | undefined;
  const stateCardPath = resolveStateCardPath();
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  const workspaceFolderPath = workspaceFolder?.uri.fsPath;
  const legacyUiForGroups = loadWorkspaceUiConfig(workspaceFolderPath);
  const shortcutGroups = new ShortcutGroupsStore(path.join(context.globalStorageUri.fsPath, "shortcut-groups.json"), legacyUiForGroups.quickSymbols);
  shortcutGroups.save(shortcutGroups.snapshot());
  const globalPreferences = new GlobalPreferencesStore(path.join(context.globalStorageUri.fsPath, "preferences.json"));
  const readUiConfig = () => {
    const config = loadWorkspaceUiConfig(workspaceFolderPath);
    const pref = globalPreferences.snapshot();
    return { ...config, profile: pref.profile, editMode: pref.editMode, errorMode: pref.errorMode, backspaceSuite: pref.backspaceSuite, deletionFollowsMovement: pref.deletionFollowsMovement };
  };
  const lexiconRegistry = new LexiconPluginRegistry(() => globalPreferences.snapshot().lexiconPlugins);
  const bundledPlugins = loadBundledLexiconPlugins(path.join(context.extensionUri.fsPath, "resources", "lexicon-packs"), {});
  for (const plugin of bundledPlugins) {
    if (plugin.manifest.adapter === "rime-ice-v1" && plugin.archivePresent) lexiconRegistry.register(new RimeIceLexiconProvider(plugin.manifest, plugin.archivePath));
  }
  const readDecorativePreviewEnabled = (): boolean =>
    vscode.workspace
      .getConfiguration(CONFIG_SECTION, workspaceFolder?.uri)
      .get<boolean>("decorativePreview", true);
  const onProfileChange = (profile: UiProfile): void => {
    globalPreferences.save({ ...globalPreferences.snapshot(), profile });
    // The workspace file watcher applies the change and refreshes the shell.
  };

  if (kernel === "next") {
    runtime = new StateRuntime({
      config: {},
      settings: {
        errorMode: "normal",
        editMode: "token",
        deletionFollowsMovement: true,
        appendTrailingNewline: true,
      },
    });
    host = new StateSessionHost(runtime, targetTracker, {
      stateCardPath,
      queryQuickSuggestions: async (raw, tones) => {
        const base = tracking.queryQuickSuggestions(raw, tones);
        const extra = await lexiconRegistry.query({ rawLatin: raw, limit: 30 });
        const seen = new Set(base.map((item) => item.target));
        for (const item of extra) {
          if (seen.has(item.text)) continue;
          const derived = deriveExperimentalTones(item.text);
          if (tones && !tones.every((wanted, i) => wanted === undefined || wanted === 0 || derived[i] === wanted)) continue;
          seen.add(item.text);
          base.push({ kind: "lexicon", target: item.text, entry: { text: item.text, syllables: [...(item.pinyin ?? [])], tones: derived, key: raw.trim().toLowerCase().replace(/['\s]/g, ""), weight: item.weight ?? 0 } });
        }
        return base;
      },
      captureQuickSuggestion: (source, target) => { tracking.captureQuickSuggestion(source, target); if (host instanceof StateSessionHost) host.postQuickSuggestions(); },
      getQuickSuggestions: () => tracking.quickSuggestions.snapshot().entries,
      onShortcutGroupsChange: (state) => { shortcutGroups.save(state); },
      onGlobalPreferencesChange: (patch) => {
        const pref = globalPreferences.snapshot();
        if (patch.voice) { pref.voice = { enabled: patch.voice.enabled === true || (patch.voice.enabled === undefined && pref.voice.enabled), punctuation: patch.voice.punctuation === "clear" || patch.voice.punctuation === "keep" ? patch.voice.punctuation : pref.voice.punctuation, numbers: patch.voice.numbers === "chinese" || patch.voice.numbers === "keep" ? patch.voice.numbers : pref.voice.numbers }; pref.legacy.voiceImported = true; }
        if (patch.quickCaptureEnabled !== undefined) { pref.quickSuggest.captureEnabled = patch.quickCaptureEnabled; pref.legacy.captureImported = true; }
        globalPreferences.save(pref);
      },
      moveQuickSuggestion: (id, placement) => {
        const moved = tracking.quickSuggestions.setPlacement(id, placement) !== null;
        runtime?.setQuickSuggestionAutoTargets(tracking.quickSuggestions.autoReplaceTargets().map((entry) => entry.target));
        return moved;
      },
      restoreQuickSuggestion: (id) => {
        const restored = tracking.quickSuggestions.restore(id);
        runtime?.setQuickSuggestionAutoTargets(tracking.quickSuggestions.autoReplaceTargets().map((entry) => entry.target));
        return restored;
      },
      trashQuickSuggestion: (id) => {
        const trashed = tracking.quickSuggestions.trash(id);
        runtime?.setQuickSuggestionAutoTargets(tracking.quickSuggestions.autoReplaceTargets().map((entry) => entry.target));
        return trashed;
      },
      onCommitted: (commit) => {
        const written = targetTracker.lastCommit;
        if (written) {
          tracking.registerCommitted(commit, written.document, written.startOffset);
          runtime?.setQuickSuggestionAutoTargets(tracking.quickSuggestions.autoReplaceTargets().map((entry) => entry.target));
          if (host instanceof StateSessionHost) host.postQuickSuggestions();
        }
      },
      onProfileChange,
      onAliasStateChange: (state) => {
        saveWorkspaceAliasState(
          workspaceFolderPath,
          state.aliasDefaults,
          state.pinnedAliases,
        );
      },
      onBubbleStateChange: (state) => {
        saveWorkspaceBubbleState(workspaceFolderPath, state);
      },
      onBubbleEntryEnabledChange: (identity, enabled) => {
        const configured = vscode.workspace
          .getConfiguration(CONFIG_SECTION, workspaceFolder?.uri)
          .get<string>("configPath", ".vscode/text-input-stack.json")
          .trim();
        const file = resolveReplacementConfigFilePath(workspaceFolderPath, configured);
        const result = setReplacementEntryEnabled(file, identity, enabled);
        if (result.ok) {
          void configLoader.load();
        } else {
          void vscode.window.showErrorMessage(
            `无法更新条目启用状态：${result.error ?? "未知错误"}`,
          );
        }
      },
    });
    host.setDecorativePreviewEnabled(readDecorativePreviewEnabled());
    configurable = runtime;
  } else {
    session = new InputStackSession({
      config: {},
      errorMode: "normal",
      editMode: "token",
      appendTrailingNewline: true,
    });
    host = new FormalSessionHost(session, targetTracker, onProfileChange);
    configurable = session;
  }

  let afterConfigReload: () => void = () => {};
  const configLoader = new ReplacementConfigLoader(configurable, () => {
    afterConfigReload();
    host.notify();
  });
  const provider = new FormalWebviewViewProvider(
    context.extensionUri,
    host as FormalViewHost,
    () => readUiConfig().profile,
    kernel === "legacy",
    () => { const p = globalPreferences.snapshot(); return { voice: p.legacy.voiceImported ? p.voice : undefined, quickCaptureEnabled: p.quickSuggest.captureEnabled, legacyVoiceImport: !p.legacy.voiceImported, legacyCaptureImport: !p.legacy.captureImported }; },
  );
  const settingsProvider = new SettingsWebviewProvider(
    () => readUiConfig(),
    (config) => {
      globalPreferences.save({ ...globalPreferences.snapshot(), profile: config.profile, editMode: config.editMode, errorMode: config.errorMode, backspaceSuite: config.backspaceSuite, deletionFollowsMovement: config.deletionFollowsMovement });
      return saveWorkspaceUiConfig(workspaceFolderPath, config);
    },
  );
  const groupsProvider = new ShortcutGroupsViewProvider(
    () => shortcutGroups.snapshot(),
    (state) => { const saved = shortcutGroups.save(state); runtime?.setShortcutGroups(saved); host?.notify(); return saved; },
  );
  const pluginsProvider = new LexiconPluginsViewProvider(
    () => loadBundledLexiconPlugins(path.join(context.extensionUri.fsPath, "resources", "lexicon-packs"), globalPreferences.snapshot().lexiconPlugins),
    (id, enabled) => {
      const plugins = loadBundledLexiconPlugins(path.join(context.extensionUri.fsPath, "resources", "lexicon-packs"), globalPreferences.snapshot().lexiconPlugins);
      if (!plugins.some((plugin) => plugin.manifest.id === id && plugin.archivePresent)) return false;
      const pref = globalPreferences.snapshot();
      pref.lexiconPlugins = { ...pref.lexiconPlugins, [id]: { enabled } };
      globalPreferences.save(pref);
      return true;
    },
  );
  const configuredReplacementPath = (): string =>
    vscode.workspace
      .getConfiguration(CONFIG_SECTION, workspaceFolder?.uri)
      .get<string>("configPath", ".vscode/text-input-stack.json")
      .trim();
  const replacementProvider = new ReplacementSettingsProvider(
    () => {
      const file = resolveReplacementConfigFilePath(
        workspaceFolderPath,
        configuredReplacementPath(),
      );
      const read = readReplacementEditFile(file);
      const ui = readUiConfig();
      return {
        path: file,
        entries: read.entries,
        pinnedAliases: ui.pinnedAliases,
        bubbleLayout: ui.bubbleLayout,
        profile: ui.profile,
        error: read.error,
      };
    },
    (entries, pinnedAliases, bubbleLayout) => {
      const file = resolveReplacementConfigFilePath(
        workspaceFolderPath,
        configuredReplacementPath(),
      );
      const result = writeReplacementEditFile(file, entries);
      if (!result.ok) {
        return result;
      }
      const saved = readReplacementEditFile(file);
      const keyBySource = new Map(
        saved.entries
          .filter((entry) => entry.kind === "alias")
          .map((entry) => [entry.key, entry.resolvedKey ?? entry.key]),
      );
      saveWorkspaceUiConfig(workspaceFolderPath, {
        ...readUiConfig(),
        // GUI transport uses raw alias names; workspace config stores derived keys.
        pinnedAliases: pinnedAliases
          .filter((source) => keyBySource.has(source))
          .map((source) => keyBySource.get(source) ?? source),
        bubbleLayout,
      });
      void configLoader.load();
      return { ok: true };
    },
  );
  const reloadUiConfig = (): void => {
    const uiConfig = readUiConfig();
    if (runtime) {
      runtime.setDeletionFollowsMovement(uiConfig.deletionFollowsMovement);
      runtime.setEditMode(uiConfig.editMode);
      runtime.setErrorMode(uiConfig.errorMode);
      if (!uiConfig.deletionFollowsMovement) {
        runtime.setBackspaceSuite(uiConfig.backspaceSuite);
      }
      runtime.setProtectCount(uiConfig.tailProtectionEnabled ? 4 : 0);
      runtime.setEntryReplaceEnabled(uiConfig.entryReplaceEnabled);
      runtime.setAliasDefaults(uiConfig.aliasDefaults);
      runtime.setPinnedAliases(uiConfig.pinnedAliases);
      runtime.setBubbleLayout(uiConfig.bubbleLayout);
      runtime.setImplicitMatchesEnabled(uiConfig.implicitMatchesEnabled);
      runtime.setHighMissAutoReplaceEnabled(uiConfig.highMissAutoReplaceEnabled);
    runtime.setShortcutGroups(shortcutGroups.snapshot());
    runtime.setQuickSuggestionAutoTargets(tracking.quickSuggestions.autoReplaceTargets().map((entry) => entry.target));
    }
    host.notify();
    provider.refreshHtml();
    settingsProvider.refresh();
  };
  const uiConfigWatcher = workspaceFolder
    ? vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(workspaceFolder, WORKSPACE_UI_CONFIG_PATH),
      )
    : null;
  uiConfigWatcher?.onDidChange(reloadUiConfig);
  uiConfigWatcher?.onDidCreate(reloadUiConfig);
  uiConfigWatcher?.onDidDelete(reloadUiConfig);
  const reconcileWorkspaceBubbleMetadata = (): void => {
    if (!runtime || !workspaceFolderPath) return;
    const entries = runtime.getBubbleEntries();
    const identities = new Set(entries.map((entry) => entry.identity));
    const aliasKeys = new Set(
      entries.filter((entry) => entry.kind === "alias").map((entry) => entry.itemKey),
    );
    const ui = readUiConfig();
    const nextLayout = Object.fromEntries(
      Object.entries(ui.bubbleLayout).filter(([identity]) => identities.has(identity)),
    );
    const nextAliasDefaults = Object.fromEntries(
      Object.entries(ui.aliasDefaults).filter(([key]) => aliasKeys.has(key)),
    );
    if (
      Object.keys(nextLayout).length !== Object.keys(ui.bubbleLayout).length ||
      Object.keys(nextAliasDefaults).length !== Object.keys(ui.aliasDefaults).length
    ) {
      saveWorkspaceUiConfig(workspaceFolderPath, {
        ...ui,
        bubbleLayout: nextLayout,
        aliasDefaults: nextAliasDefaults,
      });
    }
  };
  afterConfigReload = () => {
    reconcileWorkspaceBubbleMetadata();
    replacementProvider.refresh();
  };

  context.subscriptions.push(
    targetTracker,
    tracking,
    trackingProvider,
    host,
    configLoader,
    provider,
    settingsProvider,
    groupsProvider,
    pluginsProvider,
    replacementProvider,
    ...(uiConfigWatcher ? [uiConfigWatcher] : []),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        host instanceof StateSessionHost &&
        event.affectsConfiguration(`${CONFIG_SECTION}.decorativePreview`)
      ) {
        host.setDecorativePreviewEnabled(readDecorativePreviewEnabled());
      }
    }),
    vscode.window.registerWebviewViewProvider(
      FORMAL_VIEW_ID,
      provider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.window.registerWebviewViewProvider(
      TRACKING_VIEW_ID,
      trackingProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.window.registerWebviewViewProvider(
      SETTINGS_VIEW_ID,
      settingsProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.window.registerWebviewViewProvider(
      REPLACEMENT_VIEW_ID,
      replacementProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.window.registerWebviewViewProvider(
      "textCreationInputStack.shortcutGroupsView",
      groupsProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.window.registerWebviewViewProvider(
      "textCreationInputStack.lexiconPluginsView",
      pluginsProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.commands.registerCommand(OPEN_FORMAL_COMMAND, async () => {
      await vscode.commands.executeCommand(`${FORMAL_VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand(OPEN_FORMAL_ENGLISH_COMMAND, async () => {
      await vscode.commands.executeCommand(`${FORMAL_VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand(OPEN_SETTINGS_COMMAND, async () => {
      await vscode.commands.executeCommand(`${SETTINGS_VIEW_ID}.focus`);
    }),
  );

  await configLoader.load();
  reloadUiConfig();
  if (runtime && workspaceFolderPath) {
    const bootstrapUi = readUiConfig();
    if (!bootstrapUi.bubblePanelInitialized) {
      const pronoun = runtime
        .getBubbleEntries()
        .find((entry) => entry.kind === "alias" && entry.text === "他" && entry.enabled);
      const nextLayout = { ...bootstrapUi.bubbleLayout };
      if (pronoun && !nextLayout[pronoun.identity]) {
        nextLayout[pronoun.identity] = { row: 0, x: 8 };
      }
      saveWorkspaceBubbleState(workspaceFolderPath, {
        bubbleLayout: nextLayout,
        implicitMatchesEnabled: bootstrapUi.implicitMatchesEnabled,
        highMissAutoReplaceEnabled: bootstrapUi.highMissAutoReplaceEnabled,
        bubblePanelInitialized: true,
      });
      reloadUiConfig();
    }
  }

  return {
    kernel,
    host,
    targetTracker,
    configLoader,
    stateCardPath,
    tracking,
    session,
    runtime,
  };
}

export function deactivate(): void {
  // Subscriptions are disposed by VS Code.
}
