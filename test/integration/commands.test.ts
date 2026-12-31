/** What the commands around the transforms do when something changes under them. */

import * as vscode from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS, STORAGE } from '../../src/core/constants';
import { plan } from '../../src/extension';

const range = (start: number, end: number) => ({
  start: { line: 0, character: start },
  end: { line: 0, character: end },
});

let host: TestHost;
beforeEach(async () => {
  host = createTestHost({ plan });
  await host.start();
});
afterEach(async () => {
  await host.stop();
});

/** Starts a command and leaves it at its first question. */
async function start(command: string): Promise<{ settled: Promise<unknown> }> {
  return host.commands.executeTextEditor(command, host.editors.active!);
}

/** Holds the next notification open until it is answered with the index of an action. */
function holdNotification(): (index: number | undefined) => void {
  let answer!: (index: number | undefined) => void;
  vi.spyOn(host.notifications, 'show').mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    })
  );
  return (index) => answer(index);
}

describe('Convert Unix Timestamp', () => {
  const text = '1700000000 and more';

  it('replaces the timestamp that was selected', async () => {
    host.editors._open({ text, selections: [range(0, 10)] });
    host.quickInput._respondWith('1700000000');
    host.notifications._respondWith(0);
    await (await start(COMMANDS.CONVERT_TIMESTAMP)).settled;
    expect(host.editors._text()).toMatch(/^2023-11-1\d \d\d:\d\d:\d\d\S* and more$/);
  });

  it('leaves the text alone that took its place while the notification was open', async () => {
    host.editors._open({ text, selections: [range(0, 10)] });
    host.quickInput._respondWith('1700000000');
    const answer = holdNotification();
    const converting = await start(COMMANDS.CONVERT_TIMESTAMP);
    await vi.waitFor(() => expect(host.notifications.show).toHaveBeenCalled());
    host.editors._edit([{ range: range(0, 0), text: 'first of all: ' }]);

    answer(0);
    await converting.settled;

    expect(host.editors._text()).toBe(`first of all: ${text}`);
    expect(host.notifications.shown.at(-1)?.message).toContain('document or selection changed');
  });
});

it('keeps a digest in History while its notification is open', async () => {
  host.editors._open({ text: 'text' });
  host.quickInput._respondWith('SHA256');
  const answer = holdNotification();
  const hashing = await start(COMMANDS.HASH);
  await vi.waitFor(() => expect(host.notifications.show).toHaveBeenCalled());

  expect(host.storage.global.get(STORAGE.HISTORY)).toMatchObject({
    value: { entries: [{ kind: 'hash', output: expect.stringMatching(/^[0-9a-f]{64}$/) }] },
  });
  answer(undefined);
  await hashing.settled;
});

describe('the JSON status', () => {
  const status = () => host.languageStatus.items.find((item) => item.id === 'quickUtils.json');

  /** Reports what VS Code would, and waits for the status to settle. */
  async function report(event: 'onDidChangeActiveTextEditor' | 'onDidOpenTextDocument'): Promise<void> {
    const source = event === 'onDidOpenTextDocument' ? vscode.workspace[event] : vscode.window[event];
    const active = { document: {} } as vscode.TextEditor;
    vi.spyOn(vscode.window, 'activeTextEditor', 'get').mockReturnValue(active);
    for (const [listener] of vi.mocked(source as never as (listener: (value: unknown) => void) => void).mock.calls) {
      listener(event === 'onDidOpenTextDocument' ? active.document : active);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  it('takes comments and a last comma for JSON with Comments', async () => {
    const text = '{\n  // why\n  "a": [1, 2,],\n}';
    host.editors._open({ text, languageId: 'jsonc' });
    await report('onDidChangeActiveTextEditor');
    expect(status()?.text).toBe('$(check) Valid JSON');

    host.editors._open({ text, uri: 'file:/plain.json', languageId: 'json' });
    await report('onDidChangeActiveTextEditor');
    expect(status()?.text).toBe('$(error) Invalid JSON');
  });

  it('reads a document once for each version, and other languages not at all', async () => {
    const parse = vi.spyOn(JSON, 'parse');
    const readings = (text: string) => parse.mock.calls.filter(([input]) => input === text).length;

    host.editors._open({ text: 'const other = 1;', uri: 'file:/other.ts', languageId: 'typescript' });
    await report('onDidChangeActiveTextEditor');
    expect(readings('const other = 1;')).toBe(0);

    host.editors._open({ text: '[1]', uri: 'file:/a.json', languageId: 'json' });
    await report('onDidChangeActiveTextEditor');
    await report('onDidChangeActiveTextEditor');
    expect(readings('[1]')).toBe(1);
    expect(status()?.detail).toBe('3 bytes');

    host.editors._edit([{ range: range(1, 2), text: '12' }]);
    await report('onDidChangeActiveTextEditor');
    expect(status()?.detail).toBe('4 bytes');
    parse.mockRestore();
  });

  it('is there as soon as a document becomes JSON', async () => {
    host.editors._open({ text: '[1', languageId: 'plaintext' });
    await report('onDidChangeActiveTextEditor');
    expect(status()?.text).toBe('');
    host.editors._setLanguage('json');
    await report('onDidOpenTextDocument');
    expect(status()?.text).toBe('$(error) Invalid JSON');
  });
});
