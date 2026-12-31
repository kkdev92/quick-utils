/**
 * VS Code's Agents window.
 *
 * It has no status bar, so what is only said there is never seen, and its
 * folders are those of the agent session that is open, so they change while the
 * extension goes on running. Each scenario runs in both windows, because what
 * an editor window shows must stay as it is.
 */

import * as vscode from 'vscode';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PickItem } from '@kkdev92/vscode-ext-kit';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';

const regex = plan.services.find(({ token }) => token.id === 'quickUtils.regexClient')!.token;
const readFile = vi.mocked(vscode.workspace.fs.readFile);

let host: TestHost;

async function open(agentManaged: boolean): Promise<void> {
  host = createTestHost({
    plan,
    configureServices(services) {
      // One match, from a scan that stopped before the end of the text.
      services.replaceSingleton(regex, () => ({
        run: () => Promise.resolve({ matches: [{ index: 0, text: '1', captures: [] }], truncated: true }),
        dispose: () => undefined,
      }));
    },
  });
  host.workspace._setAgentManaged(agentManaged);
  await host.start();
}

afterEach(async () => {
  await host.stop();
  readFile.mockReset();
});

/** Queues the rows to choose, one for each picker to come. */
function choose(...values: unknown[]): void {
  for (const value of values) {
    host.quickInput._respondWith((row: PickItem<unknown>) => row.value === value);
  }
}

function type(...texts: string[]): void {
  for (const text of texts) {
    host.quickInput._respondWith(text);
  }
}

/** Runs a command on an editor that holds `text`, with its first `selected` characters selected. */
async function onText(command: string, text: string, selected = 0): Promise<void> {
  host.editors._open({
    text,
    selections: [{ start: { line: 0, character: 0 }, end: { line: 0, character: selected } }],
  });
  await (await host.commands.executeTextEditor(command, host.editors.active!)).settled;
}

/** The snippet file of each folder: one snippet, which is named after the folder. */
function snippetsIn(...folders: string[]): void {
  readFile.mockImplementation((uri) => {
    const folder = folders.find((name) => uri.path.includes(`/${name}/`));
    return folder === undefined
      ? Promise.reject(new Error('no such file'))
      : Promise.resolve(
          new TextEncoder().encode(JSON.stringify({ snippets: [{ name: folder, body: `${folder} body` }] }))
        );
  });
}

/** What each command says when it is done, as the status bar of an editor window has it. */
const DONE: Record<string, { says: string[]; run: () => Promise<unknown> }> = {
  'transforming the clipboard': {
    says: ['$(clippy) Clipboard transformed · UPPER CASE'],
    run: () => {
      host.clipboard._set('a b');
      choose('case.upper');
      return host.commands.execute(COMMANDS.TRANSFORM_CLIPBOARD);
    },
  },
  'reloading the snippets': {
    says: ['$(check) 1 snippet loaded'],
    run: () => {
      snippetsIn('workspace');
      return host.commands.execute(COMMANDS.RELOAD_PRESETS);
    },
  },
  'clearing the history': {
    says: ['$(check) History cleared'],
    run: () => {
      host.notifications._respondWith(0);
      return host.commands.execute(COMMANDS.HISTORY_CLEAR);
    },
  },
  'choosing the default secret, a new one and then a stored one': {
    says: [
      '$(lock) Secret stored (9 bytes)',
      '$(star-full) Default signing key set',
      '$(star-full) Default signing key set',
    ],
    run: async () => {
      type('hook', 'swordfish');
      await host.commands.execute(COMMANDS.SET_DEFAULT_SECRET);
      type('hook');
      await host.commands.execute(COMMANDS.SET_DEFAULT_SECRET);
    },
  },
  'replacing a secret and then deleting it': {
    says: ['$(lock) Secret replaced', '$(trash) Secret deleted'],
    run: async () => {
      type('hook', 'swordfish');
      await host.commands.execute(COMMANDS.SET_DEFAULT_SECRET);
      type('hook', 'plugh');
      const managing = host.commands.execute(COMMANDS.MANAGE_SECRETS);
      // The list opens again after each change.
      await vi.waitFor(() => expect(host.quickInput.quickPicks).toHaveLength(2));
      const list = host.quickInput.quickPicks[1]!;
      host.notifications._respondWith(0);
      list._triggerItemButton(list.items[0]!.buttons![0]!, list.items[0]!);
      await vi.waitFor(() => expect(host.quickInput.quickPicks).toHaveLength(3));
      host.quickInput.quickPicks[2]!._hide();
      await managing;
    },
  },
  'copying what an operation in the history produced': {
    says: ['$(clippy) Copied'],
    run: () => host.commands.execute(COMMANDS.HISTORY_COPY, { data: { id: 'hash.sha256', output: 'x' } }),
  },
  'copying a digest': {
    says: ['$(clippy) Copied'],
    run: () => {
      choose('sha256');
      host.notifications._respondWith(0);
      return onText(COMMANDS.HASH, 'text');
    },
  },
  'copying a timestamp': {
    says: ['$(clippy) Copied'],
    run: () => {
      type('0');
      host.notifications._respondWith(1);
      return onText(COMMANDS.CONVERT_TIMESTAMP, 'text');
    },
  },
  'saving a recipe': {
    says: ['Recipe saved'],
    run: () => {
      choose(undefined, 'add', 'case.upper', 'save');
      type('Example');
      return onText(COMMANDS.TRANSFORM_RECIPES, 'text');
    },
  },
  'ending a file watch': {
    says: ['$(eye) Stopped watching after 0 changes'],
    run: async () => {
      type('**/*.json');
      const watching = host.commands.execute(COMMANDS.WATCH_FILES);
      await vi.waitFor(() => expect(host.progress.runs).toHaveLength(1));
      host.progress.runs[0]!.cancel();
      await watching;
    },
  },
  'extracting only some of the matches': {
    says: ['$(list-selection) 1 match extracted · (only the first 500 matches were collected)'],
    run: () => {
      type('[0-9]');
      return onText(COMMANDS.EXTRACT_MATCHES, '12', 2);
    },
  },
};

const statusTexts = (): (string | undefined)[] => host.statusBar.items.map((item) => item.text);
const messages = (): string[] => host.notifications.shown.map((shown) => shown.message);

describe.each(Object.entries(DONE))('%s', (_name, { says, run }) => {
  const plain = says.map((text) => text.replace(/^\$\(.+?\) /, ''));

  it('is confirmed in the status bar of an editor window', async () => {
    await open(false);
    await run();
    expect(statusTexts()).toContain(says.at(-1));
    expect(messages().filter((message) => plain.includes(message))).toEqual([]);
  });

  it('is confirmed by a notification in the Agents window', async () => {
    await open(true);
    await run();
    expect(messages().filter((message) => plain.includes(message))).toEqual(plain);
    expect(host.notifications.shown.at(-1)).toMatchObject({ severity: 'info', modal: false });
    expect(statusTexts()).not.toContain(says.at(-1));
  });
});

it('leaves an edit to show for itself in the Agents window', async () => {
  await open(true);
  await onText(COMMANDS.UPPER_CASE, 'text', 4);
  expect(host.editors._text()).toBe('TEXT');
  expect(messages()).toEqual([]);
});

it('offers the snippets of the folder that the open session is in', async () => {
  await open(true);
  snippetsIn('one', 'two');
  for (const folder of ['one', 'two']) {
    host.workspace._setFolders([`/${folder}`]);
    await vi.waitFor(() => expect(readFile.mock.lastCall?.[0].path).toContain(`/${folder}/`));
    // A label that no row has makes the command fail.
    type(folder);
    await onText(COMMANDS.INSERT_PRESET, '');
    expect(host.editors._text()).toBe(`${folder} body`);
  }

  host.workspace._setFolders([]);
  await onText(COMMANDS.INSERT_PRESET, '');
  expect(host.editors._text()).toBe('');
  expect(messages()).toEqual(['No snippets yet. Add a .quick-utils.json to this workspace.']);
});

it('says so when the editor refuses a snippet', async () => {
  await open(true);
  snippetsIn('one');
  host.workspace._setFolders(['/one']);
  await vi.waitFor(() => expect(readFile.mock.lastCall?.[0].path).toContain('/one/'));
  type('one');
  host.editors._open({ text: '' });
  host.editors._refuseNextEdit();
  await (await host.commands.executeTextEditor(COMMANDS.INSERT_PRESET, host.editors.active!)).settled;
  expect(host.editors._text()).toBe('');
  expect(messages()).toEqual(['The editor rejected the edit. The file may be read-only.']);
});
