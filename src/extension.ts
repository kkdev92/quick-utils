/**
 * Extension entry point.
 *
 * Wiring only: every behaviour lives under `src/lib` (pure logic),
 * `src/features` (VS Code-facing) or `src/regex` (the worker).
 *
 * v2 built everything imperatively inside `activate` and pushed each piece onto
 * a disposable list. v3 *declares* it: the module below is a value, the plan
 * compiles at import time — before VS Code is touched — and the host owns every
 * registration through one stop path. Nothing in this file calls a VS Code API.
 */

import {
  Clipboard,
  FileWatchers,
  ModuleCompatibility,
  describePlan,
  Localization,
  Log,
  LogChannel,
  Notifications,
  Operations,
  Secrets,
  StatusBar,
  Webviews,
  Workspace,
  defineExtension,
  defineModule,
  filterLogger,
  serviceToken,
  type ActiveEditor,
  type ApplicationPlan,
  type OperationContext,
  type ServiceToken,
  Commands,
} from '@kkdev92/vscode-ext-kit';

import * as vscode from 'vscode';

import { Announcer, createAnnounce } from './core/announce';
import { createQuickUtilsApi } from './core/api';
import { KIT_VERSION } from './core/build';
import * as Cmd from './core/commands';
import { EditorSettings, Settings, resolveJsonIndent } from './core/config';
import { CONFIG, EXTENSION_NAME, MARKETPLACE_ID, REGEX_TESTER_VIEW_TYPE, VIEWS } from './core/constants';
import { AppLog } from './core/logging';
import { uses, type TesterServices } from './core/services';
import {
  DefaultSecret,
  FavoritesStorage,
  HistoryStorage,
  LastTransformStorage,
  RecipesStorage,
  LegacyHashAcknowledged,
} from './core/storage';
import { createTransformRegistry, type TransformRegistry } from './core/transforms';
import {
  collectDiagnostics,
  createReportChannel,
  describeDocument,
  reportState,
  type BuildInfo,
  type DiagnosticsContext,
  type ReportChannel,
} from './features/diagnostics';
import {
  convertTimestamp,
  insertDateTime,
  insertLorem,
  insertPassword,
  insertUuidV4,
  insertUuidV7,
} from './features/generate';
import {
  hashSelection,
  hmacSelection,
  hmacWithDefaultSecret,
  manageSecrets,
  setDefaultSecret,
  type HashContext,
} from './features/hash';
import { HistoryStore, HistoryTreeProvider, describeHistoryEntry, trackHistoryMenu } from './features/history';
import { registerDecodeHover } from './features/hover';
import {
  JsonStatus,
  SelectionStatus,
  inspectSelection,
  watchInspectTargets,
} from './features/inspect';
import { runPipeline } from './features/pipeline';
import { RecipeBook } from './core/recipes';
import { editRecipe } from './features/recipes';
import { loadPresets } from './features/presetLoader';
import {
  PRESET_FILE,
  PresetStore,
  insertPreset,
  reloadPresets,
  type PresetContext,
} from './features/presets';
import {
  RegexTesterProtocol,
  disposeRegexTester,
  initialiseRegexTester,
  openRegexTester,
  testSelection,
} from './features/regexTester';
import {
  extractMatches,
  replaceByPattern,
} from './features/replaceMatches';
import { ScratchpadView, resolveScratchpad } from './features/scratchpad';
import { registerOperationTimeline } from './features/timeline';
import { createToolsDragAndDrop, ToolsTreeProvider } from './features/tools';
import {
  applyTransformById,
  pickAndTransform,
  transformAgain,
  transformClipboard,
  type TransformContext,
} from './features/transform';
import { watchFiles, type WatchContext } from './features/watch';
import { RegexClient, defaultWorkerPath } from './regex/client';

// ---- Tokens for what this extension provides itself -----------------------

const Registry: ServiceToken<TransformRegistry> =
  serviceToken<TransformRegistry>('quickUtils.registry');
const History: ServiceToken<HistoryStore> = serviceToken<HistoryStore>('quickUtils.history');
const Recipes = serviceToken<RecipeBook>('quickUtils.recipeBook');
const Regex: ServiceToken<RegexClient> = serviceToken<RegexClient>('quickUtils.regexClient');
const Report: ServiceToken<ReportChannel> = serviceToken<ReportChannel>('quickUtils.report');
const Build: ServiceToken<BuildInfo> = serviceToken<BuildInfo>('quickUtils.build');
const Tools: ServiceToken<ToolsTreeProvider> =
  serviceToken<ToolsTreeProvider>('quickUtils.toolsProvider');
const HistoryView: ServiceToken<HistoryTreeProvider> =
  serviceToken<HistoryTreeProvider>('quickUtils.historyProvider');
const Presets: ServiceToken<PresetStore> = serviceToken<PresetStore>('quickUtils.presets');
const PresetReload: ServiceToken<() => Promise<void>> =
  serviceToken<() => Promise<void>>('quickUtils.presetReload');


/**
 * This build's version, for the state report.
 *
 * Read from the extension registry rather than from an `ExtensionContext`: the
 * host owns that, and a module declaration never sees one.
 */
function extensionVersion(): string {
  const packaged = vscode.extensions.getExtension(MARKETPLACE_ID);
  return (packaged?.packageJSON as { version?: string } | undefined)?.version ?? 'unknown';
}

const quickUtils = defineModule('quickUtils', { uses, compatibility: ModuleCompatibility.WorkspaceNode }, (module) => {
  // ---- What is persisted, and what is configurable -----------------------

  module.settings.add(Settings);
  module.settings.add(EditorSettings);
  module.storage.add(HistoryStorage);
  module.storage.add(FavoritesStorage);
  module.storage.add(LastTransformStorage);
  module.storage.add(RecipesStorage);
  module.storage.add(LegacyHashAcknowledged);
  module.secrets.add(DefaultSecret);

  // ---- Services ----------------------------------------------------------

  // Registered first because everything below asks for it. The ambient set in
  // `core/services` names this token rather than the framework's `Log`, so a
  // feature gets the filtered logger without knowing there is a filter.
  module.services.singleton(AppLog, {
    inject: { logger: Log, config: Settings.token },
    create: ({ logger, config }) => filterLogger(logger, () => config.read().get(CONFIG.LOG_LEVEL)),
  });

  module.services.singleton(Announcer, {
    inject: { status: StatusBar, notify: Notifications, workspace: Workspace },
    create: createAnnounce,
  });

  module.services.singleton(Registry, {
    inject: { config: Settings.token, editorConfig: EditorSettings.token, l10n: Localization },
    create: ({ config, editorConfig, l10n }) =>
      createTransformRegistry({
        jsonIndent: (scope) => resolveJsonIndent(config, editorConfig, scope),
        locale: () => l10n.language,
      }),
  });

  module.services.singleton(Recipes, {
    inject: { storage: RecipesStorage.token },
    create: ({ storage }) => new RecipeBook(storage),
  });

  module.services.singleton(History, {
    inject: { storage: HistoryStorage.token, config: Settings.token, log: AppLog },
    create: ({ storage, config, log }) =>
      new HistoryStore(storage, config, log.withFields({ feature: 'history' })),
  });

  module.services.singleton(Regex, {
    inject: { log: AppLog },
    create: ({ log }) => new RegexClient(defaultWorkerPath(), log.withFields({ feature: 'regex' })),
  });

  module.services.singleton(Report, () => createReportChannel());

  module.services.transient(Build, () => {
    const description = describePlan(plan);
    return {
      extensionVersion: extensionVersion(),
      kitVersion: KIT_VERSION,
      commands: description.commands.length,
      views: description.treeViews.length + description.webviewViews.length,
      generatedAt: new Date(),
    };
  });

  module.services.singleton(Presets, () => new PresetStore());

  // The reload closure rather than the loader function: the watcher below, the
  // reload command and activation all have to do the same thing, and binding
  // the store and logger once here is what stops the three of them from
  // drifting into three slightly different loads.
  module.services.singleton(PresetReload, {
    inject: { store: Presets, log: AppLog, workspace: Workspace },
    create:
      ({ store, log, workspace }) =>
      (): Promise<void> =>
        loadPresets(store, workspace, log.withFields({ feature: 'presets' })),
  });

  // A service rather than a tree-view local: the checkbox handler and the
  // reset command both drive the same provider.
  module.services.singleton(Tools, {
    inject: { registry: Registry, favorites: FavoritesStorage.token, l10n: Localization, log: AppLog },
    create: ({ registry, favorites, l10n, log }) =>
      new ToolsTreeProvider(registry, favorites, l10n, log.withFields({ feature: 'tools' })),
  });

  module.services.singleton(HistoryView, {
    inject: { history: History, registry: Registry, config: Settings.token, l10n: Localization },
    create: ({ history, registry, config, l10n }) =>
      new HistoryTreeProvider(history, config, l10n, (entry) =>
        describeHistoryEntry(l10n, registry, entry)
      ),
  });

  // ---- Views -------------------------------------------------------------

  module.treeViews.add({
    id: VIEWS.HISTORY,
    inject: { provider: HistoryView },
    resolveProvider: ({ provider }) => provider,
    options: { showCollapseAll: false },
  });

  module.treeViews.add({
    id: VIEWS.TOOLS,
    inject: { tools: Tools },
    resolveProvider: ({ tools }) => tools,
    options: ({ tools }) => ({
      showCollapseAll: true,
      dragAndDrop: createToolsDragAndDrop(tools),
    }),
  });

  module.webviews.addView(ScratchpadView, {
    inject: { registry: Registry },
    resolve: (view, { registry, logger, l10n, editors }) => {
      resolveScratchpad({ logger, registry, l10n, editors }, view);
    },
  });

  module.webviews.restorePanel({
    viewType: REGEX_TESTER_VIEW_TYPE,
    protocol: RegexTesterProtocol,
    inject: {
      client: Regex,
      webviews: Webviews,
      operations: Operations,
      watchers: FileWatchers,
      commands: Commands,
      workspace: Workspace,
    },
    restore: async (panel, _state, injected) => {
      // The webview restores its own pattern and subject from setState/getState,
      // so nothing has to be replayed from here.
      await initialiseRegexTester(injected, panel);
    },
  });

  // ---- Status indicators -------------------------------------------------

  module.statusBar.add(SelectionStatus);
  module.languageStatus.add(JsonStatus);

  // ---- Background wiring -------------------------------------------------

  // A glob known when this line is written, so it is declared rather than
  // started at runtime: the host binds it at activation, runs the handler in an
  // operation, and tears it down with the module. `FileWatchers.watch` is for
  // the other case — see the watch command below, where the user types the
  // pattern.
  module.fileWatchers.add({
    id: 'quickUtils.presetFile',
    patterns: `**/${PRESET_FILE}`,
    // The file is edited by hand, so changes arrive in bursts of keystroke
    // saves. Reloading once after they settle is the point.
    debounceDelay: 400,
    inject: { reload: PresetReload },
    handle: async (_operation, _events, { reload }) => {
      await reload();
    },
  });

  // Presets have to exist before the first command asks for them, and a watcher
  // only reports *changes* — a file that was already there when the window
  // opened never fires.
  module.hostedServices.add({
    id: 'quickUtils.presetLoad',
    inject: { reload: PresetReload, workspace: Workspace },
    start: async (context, { reload, workspace }) => {
      // VS Code restarts an extension when the first folder of an editor window
      // changes. The Agents window keeps it running, and its folders are those of
      // the session that is open, so the snippets have to follow.
      context.resources.own(
        workspace.onDidChangeFolders(() => {
          void reload();
        })
      );

      await reload();

      // An untrusted window reads no preset file at all (see `presetLoader.ts`),
      // and being re-activated when trust arrives is not something this
      // extension can count on: VS Code restarts the extension host only when
      // some extension's *enablement* changes, and this one declared
      // `untrustedWorkspaces.supported`, so it was already enabled and its
      // enablement does not change. It restarts only if some other installed
      // extension happens to flip. This event is the guaranteed signal.
      context.resources.own(
        vscode.workspace.onDidGrantWorkspaceTrust(() => {
          void reload();
        })
      );
    },
  });

  // The two places this extension reaches past the framework, declared so they
  // are visible in the plan and released with the module. See `hover.ts` for
  // why a hover provider is the case that earns it; a timeline provider is the
  // same case.
  module.raw.register({
    id: 'quickUtils.decodeHover',
    // No `inject`: the module's ambient set already carries `l10n` and
    // `logger`, and naming either again is a definition-time error rather than
    // a shadowing rule.
    bind: ({ registrations }, { l10n, logger }) => {
      registrations.own(registerDecodeHover(l10n, logger.withFields({ feature: 'hover' })));
    },
  });

  // A second reading of the History log: the operations recorded against a
  // file, in that file's timeline. See `timeline.ts`.
  module.raw.register({
    id: 'quickUtils.operationTimeline',
    inject: { history: History, registry: Registry },
    bind: ({ registrations }, { history, registry, l10n }) => {
      registrations.own(
        registerOperationTimeline(history, {
          labelFor: (entry) => describeHistoryEntry(l10n, registry, entry),
          canReapply: (id) => registry.has(id),
        })
      );
    },
  });

  module.hostedServices.add({
    id: 'quickUtils.inspect',
    inject: {
      selectionStatus: SelectionStatus.token,
      jsonStatus: JsonStatus.token,
    },
    start: (context, injected) => {
      context.resources.own(watchInspectTargets(injected));
    },
  });

  module.hostedServices.background({
    id: 'quickUtils.historyMenu',
    inject: { commands: Commands, history: History },
    run: trackHistoryMenu,
  });

  module.hostedServices.add({
    id: 'quickUtils.favoritesCheckbox',
    inject: { tools: Tools, log: AppLog },
    start: (context, { tools, log }) => {
      context.resources.own(
        tools.onDidChangeCheckboxState((changes) => {
          void (async (): Promise<void> => {
            for (const change of changes) {
              const commandId = change.item.data?.command;
              if (commandId !== undefined) {
                await tools.setFavorite(commandId, change.checked);
              }
            }
          })().catch((error: unknown) => {
            log.error('Could not update favorites', error);
          });
        })
      );
    },
  });

  // ---- Commands ----------------------------------------------------------

  /** What each family of features needs beyond the module's own set. */
  const transforming = {
    registry: Registry,
    history: History,
    lastTransform: LastTransformStorage.token,
    status: StatusBar,
  } as const;
  const generating = { history: History, status: StatusBar } as const;
  const hashing = {
    history: History,
    secrets: Secrets,
    defaultSecret: DefaultSecret.token,
    legacyAcknowledged: LegacyHashAcknowledged.token,
    status: StatusBar,
  } as const;
  const testing = {
    client: Regex,
    status: StatusBar,
    webviews: Webviews,
    operations: Operations,
    watchers: FileWatchers,
    commands: Commands,
    workspace: Workspace,
  } as const;
  const reporting = { history: History, secrets: Secrets, report: Report, build: Build } as const;

  /**
   * Binds an editor feature to the dependencies its context is made of.
   *
   * The injected bag *is* the context — the module's ambient set plus whatever
   * is named here. There is nothing left to assemble, which is what the five
   * bundling services used to do.
   */
  const onEditor = <TDeps extends Record<string, ServiceToken<unknown>>, TContext>(
    inject: TDeps,
    run: (context: TContext, editor: ActiveEditor) => Promise<void> | void
  ): {
    inject: TDeps;
    execute: (
      operation: OperationContext,
      editor: ActiveEditor,
      args: readonly [],
      injected: TContext
    ) => Promise<void>;
  } => ({
    inject,
    execute: async (_operation, editor, _args, injected): Promise<void> => {
      await run(injected, editor);
    },
  });

  module.commands.handleTextEditor(Cmd.Transform, onEditor(transforming, pickAndTransform));
  module.commands.handleTextEditor(Cmd.TransformAgain, onEditor(transforming, transformAgain));
  module.commands.handleTextEditor(Cmd.TransformPipeline, onEditor(transforming, runPipeline));
  module.commands.handleTextEditor(Cmd.TransformRecipes, {
    inject: { ...transforming, recipes: Recipes, logChannel: LogChannel },
    execute: (operation, editor, _args, services) => editRecipe(services, editor, operation.signal),
  });

  module.commands.handleTextEditor(Cmd.GenerateUuid, onEditor(generating, insertUuidV4));
  module.commands.handleTextEditor(Cmd.GenerateUuidV7, onEditor(generating, insertUuidV7));
  module.commands.handleTextEditor(Cmd.GeneratePassword, onEditor(generating, insertPassword));
  module.commands.handleTextEditor(Cmd.GenerateLorem, onEditor(generating, insertLorem));
  module.commands.handleTextEditor(Cmd.InsertDate, onEditor(generating, insertDateTime));
  module.commands.handleTextEditor(Cmd.ConvertTimestamp, onEditor(generating, convertTimestamp));

  module.commands.handleTextEditor(Cmd.Hash, onEditor(hashing, hashSelection));
  module.commands.handleTextEditor(Cmd.Hmac, onEditor(hashing, hmacSelection));
  module.commands.handleTextEditor(Cmd.HmacDefault, onEditor(hashing, hmacWithDefaultSecret));
  module.commands.handleTextEditor(Cmd.Inspect, onEditor({}, inspectSelection));
  module.commands.handleTextEditor(Cmd.InspectDocument, onEditor(reporting, describeDocument));

  module.commands.handle(Cmd.TransformClipboard, {
    inject: { ...transforming, clipboard: Clipboard },
    execute: (_operation, _args, context) => transformClipboard(context),
  });

  module.commands.handle(Cmd.ManageSecrets, {
    inject: hashing,
    execute: (_operation, _args, context: HashContext) => manageSecrets(context),
  });

  module.commands.handle(Cmd.SetDefaultSecret, {
    inject: hashing,
    execute: (_operation, _args, context: HashContext) => setDefaultSecret(context),
  });

  module.commands.handle(Cmd.OpenRegexTester, {
    inject: testing,
    execute: (_operation, _args, context: TesterServices) => openRegexTester(context),
  });

  module.commands.handleTextEditor(Cmd.TestSelection, {
    inject: testing,
    execute: (_operation, editor, _args, context: TesterServices) => testSelection(context, editor),
  });

  module.commands.handle(Cmd.ReportState, {
    inject: reporting,
    execute: (_operation, _args, context: DiagnosticsContext) => reportState(context),
  });

  module.commands.handle(Cmd.CollectDiagnostics, {
    inject: reporting,
    execute: (_operation, _args, context: DiagnosticsContext) => collectDiagnostics(context),
  });

  module.commands.handle(Cmd.HistoryClear, {
    inject: { history: History, view: HistoryView },
    execute: async (_operation, _args, { announce, notify, l10n, history, view }) => {
      const confirmed = await notify.confirm(l10n.t('Clear the operation history?'), {
        detail: l10n.t('This cannot be undone.'),
        yesText: l10n.t('Clear'),
      });
      if (confirmed) {
        await history.clear();
        view.resetPaging();
        announce('$(check) ' + l10n.t('History cleared'), 2000);
      }
    },
  });

  module.commands.handle(Cmd.HistoryLoadMore, {
    inject: { view: HistoryView },
    execute: (_operation, _args, { view }) => {
      view.loadMore();
    },
  });

  module.commands.handle(Cmd.HistoryCopy, {
    inject: { clipboard: Clipboard },
    execute: async (_operation, [item], { announce, notify, l10n, clipboard }) => {
      const output = item?.data?.output;
      if (output === undefined) {
        notify.error(l10n.t('That entry has no recorded output.'), { wait: false });
        return;
      }
      await clipboard.writeText(output);
      announce('$(clippy) ' + l10n.t('Copied'), 1500);
    },
  });

  module.commands.handle(Cmd.HistoryReapply, {
    inject: transforming,
    execute: async (_operation, [item], context: TransformContext) => {
      const editor = context.editors.active;
      if (editor === undefined) {
        context.notify.error(context.l10n.t('Open a file first — there is no active editor.'), { wait: false });
        return;
      }
      const id = item?.data?.id;
      if (id === undefined || !context.registry.has(id)) {
        context.notify.error(context.l10n.t('That operation cannot be applied again.'), { wait: false });
        return;
      }
      await applyTransformById(context, editor, id);
    },
  });

  module.commands.handle(Cmd.ToolsResetFavorites, {
    inject: { tools: Tools },
    execute: async (_operation, _args, { notify, l10n, tools }) => {
      const confirmed = await notify.confirm(l10n.t('Remove all favorites?'), {
        severity: 'info',
        yesText: l10n.t('Remove'),
      });
      if (confirmed) {
        await tools.resetFavorites();
      }
    },
  });

  // ---- Workspace presets -------------------------------------------------

  const presetContext = { presets: Presets, reload: PresetReload } as const;

  module.commands.handleTextEditor(Cmd.InsertPreset, {
    inject: presetContext,
    execute: (_operation, editor, _args, injected: PresetContext) =>
      insertPreset(injected, editor),
  });

  module.commands.handle(Cmd.ReloadPresets, {
    inject: presetContext,
    execute: (_operation, _args, injected: PresetContext) => reloadPresets(injected),
  });

  module.commands.handle(Cmd.WatchFiles, {
    inject: { watchers: FileWatchers },
    execute: (operation, _args, injected: WatchContext) => watchFiles(injected, operation),
  });
});

// Keep each family's common services local to the commands that use them.
const transforms = defineModule('quickUtils.transforms', {
  compatibility: ModuleCompatibility.WorkspaceNode,
  uses: {
    logger: uses.logger, notify: uses.notify, l10n: uses.l10n,
    registry: Registry, history: History, lastTransform: LastTransformStorage.token,
    status: StatusBar,
  },
}, (module) => {
  const entries = [
    [Cmd.UpperCase, 'case.upper'],
    [Cmd.LowerCase, 'case.lower'],
    [Cmd.CamelCase, 'case.camel'],
    [Cmd.PascalCase, 'case.pascal'],
    [Cmd.SnakeCase, 'case.snake'],
    [Cmd.KebabCase, 'case.kebab'],
    [Cmd.ConstantCase, 'case.constant'],
    [Cmd.TitleCase, 'case.title'],
    [Cmd.Base64Encode, 'codec.base64Encode'],
    [Cmd.Base64Decode, 'codec.base64Decode'],
    [Cmd.UrlEncode, 'codec.urlEncode'],
    [Cmd.UrlDecode, 'codec.urlDecode'],
    [Cmd.SortLines, 'lines.sortAscending'],
    [Cmd.DedupeLines, 'lines.dedupe'],
    [Cmd.JsonFormat, 'json.format'],
    [Cmd.JsonMinify, 'json.minify'],
    [Cmd.JsonSortKeys, 'json.sortKeys'],
  ] as const;
  for (const [command, id] of entries) {
    module.commands.handleTextEditor(command, (_op, editor, _args, services) =>
      applyTransformById(services, editor, id)
    );
  }
});

const matches = defineModule('quickUtils.matches', {
  compatibility: ModuleCompatibility.WorkspaceNode,
  uses: {
    logger: uses.logger, notify: uses.notify, l10n: uses.l10n, config: uses.config,
    ask: uses.ask, editors: uses.editors, announce: uses.announce, client: Regex, status: StatusBar,
  },
}, (module) => {
  const entries = [
    [Cmd.ReplaceMatches, replaceByPattern],
    [Cmd.ExtractMatches, extractMatches],
  ] as const;
  for (const [command, run] of entries) {
    module.commands.handleTextEditor(command, (op, editor, _args, services) =>
      run({ ...services, progress: op.progress }, editor)
    );
  }
});

const app = defineExtension({
  name: EXTENSION_NAME,
  modules: [quickUtils, transforms, matches],
  exports: {
    inject: { registry: Registry },
    create: ({ registry }) => createQuickUtilsApi(registry),
  },
});

/**
 * The compiled plan, for tests that run the application rather than the bundle.
 *
 * `createTestHost` binds this exact plan to fakes, so a test can start the whole
 * thing without VS Code. Exporting it is what makes that possible — and it is
 * the plan `activate` uses, so there is no second, test-shaped definition to
 * keep in step with this one.
 */
export const plan: ApplicationPlan = app.plan;

export const activate = app.activate;

export async function deactivate(): Promise<void> {
  disposeRegexTester();
  await app.deactivate();
}
