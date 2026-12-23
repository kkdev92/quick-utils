/**
 * The production plan, on fakes.
 *
 * The other integration suite loads the built bundle and activates it against a
 * mock of the `vscode` module — it proves the packaged artefact works. This one
 * is a level up: `createTestHost` takes the very module `extension.ts` ships and
 * binds it to the framework's fakes, with no `vscode` involved at all.
 *
 * What that buys, and why both exist:
 *
 * - **There is no second definition.** A test that declared its own commands
 *   and services would pass while the real one was broken. The import below is
 *   the same object the extension host gets.
 * - **The fakes are drivable.** `host.settings`, `host.storage`,
 *   `host.quickInput` and the rest are inputs, so a scenario can be set up
 *   ("nothing stored, the user picks the second item") without a workspace.
 * - **Leaks are checked.** `host.leaks()` reports registrations and resources
 *   still held after `stop()`, which is the one assertion no unit test can make
 *   and no manual pass would notice.
 */

import * as vscode from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';
import { describePlan, PreflightError, ServiceLifetime, UiKind } from '@kkdev92/vscode-ext-kit';

import { COMMANDS, EXTENSION_NAME, TIMELINE, VIEWS } from '../../src/core/constants';
import { HistoryStorage } from '../../src/core/storage';
import { plan } from '../../src/extension';

/** A fresh host per test, over the one plan the extension actually ships. */
function createHost(): TestHost {
  return createTestHost({ plan });
}

describe('the application, run on fakes', () => {
  let host: TestHost;

  beforeEach(() => {
    host = createHost();
  });

  it('compiled: no duplicate ids, no missing or circular dependencies', () => {
    // Static preflight runs while `extension.ts` is evaluated, so importing the
    // plan at the top of this file is the assertion — a duplicate command id or
    // a service depending on itself throws there. Stated out loud because it is
    // the whole of the preflight guarantee and it is easy to read past.
    expect(plan.commands.length + plan.textEditorCommands.length).toBe(
      Object.keys(COMMANDS).length
    );
  });

  it.each([COMMANDS.HISTORY_COPY, COMMANDS.HISTORY_REAPPLY])(
    'handles %s without a history row',
    async (command) => {
      await host.start();
      try {
        host.editors._open({ text: 'keep' });
        await host.commands.execute(command);
        expect(host.editors._text()).toBe('keep');
        expect(host.clipboard.writes).toEqual([]);
        expect(host.notifications.shown.at(-1)?.message).toBe(
          command === COMMANDS.HISTORY_COPY
            ? 'That entry has no recorded output.'
            : 'That operation cannot be applied again.'
        );
      } finally {
        await host.stop();
      }
    }
  );

  it.each([
    COMMANDS.HISTORY_COPY,
    COMMANDS.HISTORY_REAPPLY,
    COMMANDS.TRANSFORM_CLIPBOARD,
    COMMANDS.RELOAD_PRESETS,
  ])('ends %s while its message is still open', async (command) => {
    // VS Code answers a notification when it is closed. Nobody closes this one.
    await host.start();
    const show = vi.spyOn(host.notifications, 'show').mockReturnValue(new Promise(() => {}));

    await host.commands.execute(command);

    expect(show).toHaveBeenCalledOnce();
    await host.stop();
  });

  it('registers every declared command when it starts', async () => {
    await host.start();

    const registered = new Set(host.commands.registeredIds);
    const missing = Object.values(COMMANDS).filter((id) => !registered.has(id));

    expect(missing).toEqual([]);
    await host.stop();
  });

  it('wires every kit service into the extension plan', () => {
    const description = describePlan(plan);
    const registrations = [
      ...description.services, ...description.commands, ...description.hostedServices,
      ...description.fileWatchers, ...description.treeViews, ...description.webviewViews,
      ...description.webviewSerializers, ...description.rawRegistrations,
    ];
    const injections = new Set(registrations.flatMap(entry => Object.values(entry.dependencies)));
    expect(description.frameworkServices.filter(service => !injections.has(service))).toEqual([]);
    expect(description.services.some(service => service.lifetime === ServiceLifetime.Transient)).toBe(true);
  });

  it('accepts a browser connected to a Node workspace host and rejects a local web worker', async () => {
    const remote = createTestHost({ plan, environment: { uiKind: UiKind.Web, runtime: 'node', remoteName: 'codespaces' } });
    await remote.start();
    await remote.stop();

    const worker = createTestHost({ plan, environment: { uiKind: UiKind.Desktop, runtime: 'webworker' } });
    await expect(worker.start()).rejects.toBeInstanceOf(PreflightError);
    expect(worker.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('creates its declared views and status items at activation', async () => {
    await host.start();

    // Declared UI is built eagerly rather than on first injection, so it is
    // there before any command runs.
    expect(host.treeViews.views.map((view) => view.id)).toEqual(
      expect.arrayContaining([VIEWS.HISTORY, VIEWS.TOOLS])
    );
    expect(host.webviews.views.map((view) => view.id)).toContain(VIEWS.SCRATCHPAD);
    expect(host.statusBar.items).not.toHaveLength(0);
    expect(host.languageStatus.items).not.toHaveLength(0);

    await host.stop();
  });

  it('watches the workspace preset file', async () => {
    await host.start();

    // The glob is declared, so the watcher exists from activation rather than
    // from whenever something first asks for presets.
    expect(host.fileWatchers._watchedPatterns()).toContain('**/.quick-utils.json');

    await host.stop();
  });

  it('reads the preset file only once trust arrives', async () => {
    // The extension declares `untrustedWorkspaces.supported`, so it keeps
    // running in an untrusted window — and because its own enablement never
    // changes, VS Code does not restart the extension host on its account. It
    // is re-activated only if some other installed extension happens to flip.
    // Without listening for the grant, whatever was declined stays unread.
    const workspace = vscode.workspace as unknown as {
      isTrusted: boolean;
      workspaceFolders: unknown;
      fs: { readFile: ReturnType<typeof vi.fn> };
      onDidGrantWorkspaceTrust: ReturnType<typeof vi.fn>;
    };
    const previous = {
      trusted: workspace.isTrusted,
      folders: workspace.workspaceFolders,
    };
    workspace.isTrusted = false;
    workspace.workspaceFolders = [{ uri: vscode.Uri.file('/repo'), name: 'repo', index: 0 }];
    workspace.fs.readFile.mockResolvedValue(
      new TextEncoder().encode(JSON.stringify({ snippets: [{ name: 'header', body: '// (c)' }] }))
    );
    workspace.fs.readFile.mockClear();
    workspace.onDidGrantWorkspaceTrust.mockClear();

    try {
      await host.start();
      expect(workspace.fs.readFile).not.toHaveBeenCalled();

      const [listener] = workspace.onDidGrantWorkspaceTrust.mock.calls[0] ?? [];
      expect(listener).toBeTypeOf('function');

      workspace.isTrusted = true;
      (listener as () => void)();
      await vi.waitFor(() => {
        expect(workspace.fs.readFile).toHaveBeenCalled();
      });

      await host.stop();
    } finally {
      workspace.isTrusted = previous.trusted;
      workspace.workspaceFolders = previous.folders;
    }
  });

  it('runs a command through the real handler', async () => {
    await host.start();

    // Nothing is in history, so this is the empty-state path — chosen because
    // it needs no editor, and it still goes through command binding, the
    // operation executor and the injected services.
    await host.commands.execute(COMMANDS.HISTORY_CLEAR);

    expect(host.diagnostics.map((entry) => entry.event)).toContain('operation.completed');
    await host.stop();
  });

  it('publishes whether the History view has entries and releases the key on stop', async () => {
    const values: unknown[] = [];
    host.commands.register('setContext', (key, value) => {
      if (key === 'quickUtils.hasHistory') {
        values.push(value);
      }
    });
    await host.start();
    try {
      expect(values).toEqual([false]);
      host.editors._open({ text: '' });
      const command = await host.commands.executeTextEditor(COMMANDS.GENERATE_UUID, host.editors.active!);
      await command.settled;
      expect(values).toEqual([false, true]);
      host.notifications._respondWith(0);
      await host.commands.execute(COMMANDS.HISTORY_CLEAR);
      expect(values).toEqual([false, true, false]);
    } finally {
      await host.stop();
    }
    expect(values.at(-1)).toBeUndefined();
    expect(values).toHaveLength(4);
  });

  it('clears the key after an in-flight publication of restored history', async () => {
    await host.storage.global.update(HistoryStorage.key, {
      v: 2,
      value: { version: 2, entries: [{ id: 'case.upper', kind: 'transform', timestamp: 1 }] },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const values: unknown[] = [];
    host.commands.register('setContext', async (key, value) => {
      if (key !== 'quickUtils.hasHistory') {
        return;
      }
      if (value === true) {
        await gate;
      }
      values.push(value);
    });
    await host.start();
    const stopping = host.stop();
    release();
    await stopping;
    expect(values).toEqual([true, undefined]);
  });

  it('holds nothing after it stops', async () => {
    await host.start();
    await host.commands.execute(COMMANDS.HISTORY_CLEAR);
    await host.stop();

    // The single-cleanup-owner rule, as a number: every registration and every
    // resource the application took is released by `stop()`, including the ones
    // a command's operation created while running, and no command is left
    // answering after the host has gone.
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('starts and stops without logging an error', async () => {
    await host.start();
    await host.stop();

    expect(host.logs.at('error')).toEqual([]);
  });

  // `quickUtils.logLevel` was declared, documented and localised for a while
  // with nothing reading it, so this pair is about the wiring rather than the
  // comparison — `HistoryStore` takes its logger from the injected token, and
  // that is the seam where a filter is easy to forget.
  it('logs at info by default', async () => {
    await host.start();
    host.notifications._respondWith(0); // confirm the clear, which is what logs
    await host.commands.execute(COMMANDS.HISTORY_CLEAR);

    expect(host.logs.at('info').map((entry) => entry.message)).toContain('History cleared');
    await host.stop();
  });

  it('drops an info entry once logLevel is raised to warn', async () => {
    host.settings._set('quickUtils', 'logLevel', 'globalValue', 'warn');
    await host.start();
    host.notifications._respondWith(0);
    await host.commands.execute(COMMANDS.HISTORY_CLEAR);

    expect(host.logs.at('info').map((entry) => entry.message)).not.toContain('History cleared');
    await host.stop();
  });
});

/**
 * The Timeline view's source, through the plan the extension ships.
 *
 * `test/unit/timeline.test.ts` runs the provider over a log it fills by hand.
 * Here nothing is filled by hand: a command runs against a document that has a
 * location, and the provider the plan registered is asked for that document's
 * timeline. That is the path from "the user ran something" to "the file's
 * timeline shows it", and the rows are then handed to the row's own commands
 * the way VS Code hands them over.
 */
describe("a file's timeline, run on fakes", () => {
  // The fake editor takes `scheme:path` and reports the URI in its usual form.
  const OPEN_NOTES = 'file:/work/notes.md';
  const NOTES = 'file:///work/notes.md';
  const register = vi.mocked(vscode.workspace.registerTimelineProvider);
  const wholeLine = [{ start: { line: 0, character: 0 }, end: { line: 0, character: 11 } }];

  let host: TestHost;

  beforeEach(async () => {
    register.mockClear();
    host = createHost();
    await host.start();
  });

  afterEach(async () => {
    await host.stop();
  });

  /** The provider the running application registered. */
  function source(): vscode.TimelineProvider {
    const provider = register.mock.calls.at(-1)?.[3];
    if (provider === undefined) {
      throw new Error('no timeline provider was registered');
    }
    return provider;
  }

  /** The rows VS Code would get for `uri`. */
  function rowsFor(uri: string): readonly vscode.TimelineItem[] {
    const timeline = source().provideTimeline(
      { toString: () => uri } as unknown as vscode.Uri,
      { triggerKind: vscode.TimelineTriggerKind.Invoke },
      { isCancellationRequested: false } as unknown as vscode.CancellationToken
    ) as vscode.Timeline;
    return timeline.items;
  }

  /** Runs an editor command against the active document and waits for its handler. */
  async function run(command: string): Promise<void> {
    const started = await host.commands.executeTextEditor(command, host.editors.active!);
    await started.settled;
  }

  it('declares the source as a managed registration, next to the hover', () => {
    expect(describePlan(plan).rawRegistrations.map((registration) => registration.id).sort()).toEqual([
      'quickUtils.decodeHover',
      'quickUtils.operationTimeline',
    ]);
  });

  it('adds one source for every scheme when it starts', () => {
    expect(register.mock.calls.map((call) => call.slice(0, 3))).toEqual([
      [TIMELINE.SOURCE, EXTENSION_NAME, '*'],
    ]);
  });

  it('removes the source when it stops', async () => {
    const registration = register.mock.results[0]?.value as vscode.Disposable;
    expect(registration.dispose).not.toHaveBeenCalled();

    await host.stop();

    expect(registration.dispose).toHaveBeenCalledTimes(1);
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('shows an operation in the timeline of the file it ran against', async () => {
    host.editors._open({ text: 'hello world', uri: OPEN_NOTES, selections: wholeLine });

    await run(COMMANDS.UPPER_CASE);

    expect(host.editors._text()).toBe('HELLO WORLD');
    const rows = rowsFor(NOTES);
    expect(rows.map((row) => row.contextValue)).toEqual([`${TIMELINE.ITEM}${TIMELINE.REAPPLY}`]);
    // The name the transform registry gives it, which is what History shows.
    expect(rows[0]?.label).toBe('UPPER CASE');
    expect(rowsFor('file:///work/other.md')).toEqual([]);
  });

  it('keeps an operation on a document without a location out of every timeline', async () => {
    // An untitled document: the operation still runs and is still recorded,
    // but there is no file for a timeline to be about.
    host.editors._open({ text: 'hello world', uri: 'untitled:Untitled-1', selections: wholeLine });

    await run(COMMANDS.UPPER_CASE);

    expect(host.editors._text()).toBe('HELLO WORLD');
    expect(host.storage.global.get(HistoryStorage.key)).toMatchObject({
      value: { entries: [{ id: 'case.upper' }] },
    });
    expect(rowsFor('untitled://Untitled-1')).toEqual([]);
    expect(rowsFor('untitled:Untitled-1')).toEqual([]);
  });

  it('applies an operation again from its row', async () => {
    host.editors._open({ text: 'hello world', uri: OPEN_NOTES, selections: wholeLine });
    await run(COMMANDS.UPPER_CASE);
    await run(COMMANDS.LOWER_CASE);
    expect(host.editors._text()).toBe('hello world');
    const upper = rowsFor(NOTES).at(-1);

    // VS Code passes the row, then the file and the source id.
    await host.commands.execute(COMMANDS.HISTORY_REAPPLY, upper, { toString: () => NOTES }, TIMELINE.SOURCE);

    expect(host.editors._text()).toBe('HELLO WORLD');
    expect(rowsFor(NOTES)).toHaveLength(3);
  });

  it("copies an operation's output from its row", async () => {
    host.editors._open({ text: '', uri: OPEN_NOTES });
    await run(COMMANDS.GENERATE_UUID);
    const [row] = rowsFor(NOTES);
    const generated = host.editors._text();

    expect(row?.contextValue).toBe(`${TIMELINE.ITEM}${TIMELINE.OUTPUT}`);
    expect(row?.description).toBe(generated);

    await host.commands.execute(COMMANDS.HISTORY_COPY, row, { toString: () => NOTES }, TIMELINE.SOURCE);

    expect(generated).toMatch(/^[0-9a-f-]{36}$/u);
    expect(host.clipboard.writes).toEqual([generated]);
  });

  it('empties every timeline when History is cleared', async () => {
    host.editors._open({ text: 'hello world', uri: OPEN_NOTES, selections: wholeLine });
    await run(COMMANDS.UPPER_CASE);
    expect(rowsFor(NOTES)).toHaveLength(1);

    host.notifications._respondWith(0);
    await host.commands.execute(COMMANDS.HISTORY_CLEAR);

    expect(rowsFor(NOTES)).toEqual([]);
  });
});
