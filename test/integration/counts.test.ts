/**
 * Counts of one.
 *
 * A text that only has a plural reads well for any other number, and in
 * Japanese for one as well, so nothing else shows that its singular is missing.
 */

import { afterEach, expect, it, vi } from 'vitest';

import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';

let host: TestHost;

/** Starts on an editor that holds `text`, all of it selected. */
async function open(text = '', languageId = 'plaintext'): Promise<void> {
  host = createTestHost({ plan });
  const lines = text.split('\n');
  const end = { line: lines.length - 1, character: lines.at(-1)!.length };
  host.editors._open({ text, languageId, selections: [{ start: { line: 0, character: 0 }, end }] });
  await host.start();
}

afterEach(async () => {
  await host.stop();
});

const statusTexts = (): (string | undefined)[] => host.statusBar.items.map((item) => item.text);

it.each([
  ['x', '1 character · 1 word · 1 line · 1 byte'],
  ['two\nwords', '9 characters · 2 words · 2 lines · 9 bytes'],
])('is written as one beside the selection %j', async (text, tooltip) => {
  await open(text);
  await vi.waitFor(() =>
    expect(host.statusBar.items.map((item) => item.tooltip)).toContain(tooltip)
  );
});

it.each([
  ['1', '1 byte'],
  ['[1]', '3 bytes'],
])('is written as one in the JSON status of %s', async (text, detail) => {
  await open(text, 'json');
  const status = host.languageStatus.items.find((item) => item.id === 'quickUtils.json');
  expect(status?.detail).toBe(detail);
});

it('is written as one in the list of paragraphs', async () => {
  await open();
  const inserting = host.commands.executeTextEditor(COMMANDS.GENERATE_LOREM, host.editors.active!);
  await vi.waitFor(() => expect(host.quickInput.quickPicks).toHaveLength(1));
  const list = host.quickInput.quickPicks[0]!;
  expect(list.items.slice(0, 2).map((item) => item.label)).toEqual(['1 paragraph', '2 paragraphs']);
  list._hide();
  await (await inserting).settled;
});

it('is written as one while files are watched, and at the end', async () => {
  await open();
  host.quickInput._respondWith('**/*.log');
  const watching = host.commands.execute(COMMANDS.WATCH_FILES);
  await vi.waitFor(() => expect(host.fileWatchers._watchedPatterns()).toContain('**/*.log'));
  host.fileWatchers._emit('change', '/workspace/a.log');
  await vi.waitFor(() => expect(host.progress.runs[0]?.reports).toEqual([{ message: '1 change' }]));
  host.progress.runs[0]!.cancel();
  await watching;
  expect(statusTexts()).toContain('$(eye) Stopped watching after 1 change');
});

it('is written as one for the size of a secret', async () => {
  await open();
  // The next message replaces this one in the status bar at once. In the Agents
  // window both are notifications.
  host.workspace._setAgentManaged(true);
  host.quickInput._respondWith('hook');
  host.quickInput._respondWith('x');
  await host.commands.execute(COMMANDS.SET_DEFAULT_SECRET);
  expect(host.notifications.shown.map(({ message }) => message)).toContain('Secret stored (1 byte)');
});
