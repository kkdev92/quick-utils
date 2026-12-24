/**
 * What the pages of the Regex Tester and the Scratchpad ask the extension for.
 *
 * Any script in a page can post a message, so a request that is not what the
 * page sends must do nothing. What the person typed into the page is another
 * matter: that is answered with what is wrong with it.
 */

import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMockLogger, createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS, REGEX_TESTER_VIEW_TYPE, VIEWS } from '../../src/core/constants';
import { plan } from '../../src/extension';
import { disposeRegexTester } from '../../src/features/regexTester';
import { RegexClient } from '../../src/regex/client';

const regex = plan.services.find(({ token }) => token.id === 'quickUtils.regexClient')!.token;

let host: TestHost;
/** What each pattern that reached the worker came to. */
let runs: Promise<unknown>[];

beforeEach(async () => {
  runs = [];
  const client = new RegexClient(join(__dirname, '../../dist/regex-worker.js'), createMockLogger(vi));
  host = createTestHost({
    plan,
    configureServices(services) {
      services.replaceSingleton(regex, () => ({
        run(...args: Parameters<RegexClient['run']>) {
          const run = client.run(...args);
          runs.push(run);
          return run;
        },
        dispose: () => client.dispose(),
      }));
    },
  });
  host.webviews._addFile('media/webview/regex-tester.html', '<html></html>');
  await host.start();
});

// In the order of `deactivate`, which the Test Host does not call.
afterEach(async () => {
  disposeRegexTester();
  await host.stop();
});

type Page = Pick<TestHost['webviews']['panels'][number], 'posted' | '_receive'>;

/** Sends a request as a page does, and returns the answer. */
async function ask(page: Page, method: string, params: unknown): Promise<unknown> {
  page._receive({ k: 'req', id: method, method, params });
  const answer = () => page.posted.find((sent) => (sent as { id?: string }).id === method);
  await vi.waitFor(() => expect(answer()).toBeDefined());
  return answer();
}

/** How many messages the log says were refused. */
const refused = () =>
  host.logs.at('warn').filter((entry) => entry.message.startsWith('webview message is invalid')).length;

describe('the Regex Tester', () => {
  async function open() {
    await host.commands.execute(COMMANDS.OPEN_REGEX_TESTER);
    return host.webviews.panels[0]!;
  }

  /** The panel that was open when the window was closed, as VS Code hands it back. */
  const restore = () =>
    host.webviews.serializers
      .find(({ viewType }) => viewType === REGEX_TESTER_VIEW_TYPE)!
      ._restore({ pattern: 'a', flags: '', subject: 'a' });

  it.each([['opened', open], ['restored', restore]])('answers a page that is %s', async (_, panel) => {
    const answer = await ask(await panel(), 'test', { pattern: '\\d+', flags: '', input: 'a1 b22' });
    expect(answer).toMatchObject({ ok: true, result: { truncated: false, summary: '2 matches' } });
  });

  it.each([
    ['a flag that does not exist', { pattern: 'a', flags: 'x' }],
    ['a pattern that is too long', { pattern: 'a'.repeat(4097), flags: '' }],
  ])('tells the page about %s, and runs nothing', async (_, typed) => {
    const answer = await ask(await open(), 'test', { ...typed, input: 'a' });
    expect(answer).toMatchObject({ ok: true, result: { error: 'Invalid request.' } });
    expect(runs).toHaveLength(0);
    expect(refused()).toBe(0);
  });

  it('tells the page what is wrong with a pattern, and leaves no error in the log', async () => {
    const answer = await ask(await open(), 'test', { pattern: '(', flags: '', input: 'a' });
    const error = expect.stringContaining('Invalid regular expression') as unknown;
    expect(answer).toMatchObject({ ok: true, result: { error } });
    expect(host.logs.at('error')).toEqual([]);
  });

  it.each([
    ['test', 'opened', open, { pattern: 1, flags: '', input: 'a' }],
    ['test', 'restored', restore, { pattern: 1, flags: '', input: 'a' }],
    ['revealMatch', 'opened', open, { index: -1, length: 1 }],
  ])('refuses a request %s that a page does not send (%s)', async (method, _, panel, params) => {
    expect(await ask(await panel(), method, params)).toMatchObject({ ok: false });
    expect(runs).toHaveLength(0);
    expect(refused()).toBe(1);
  });

  it('stops the pattern that runs when the panel is closed, and reports nothing', async () => {
    const panel = await open();
    const params = { pattern: '(a+)+$', flags: '', input: `${'a'.repeat(40)}b` };
    panel._receive({ k: 'req', id: 'slow', method: 'test', params });
    await vi.waitFor(() => expect(runs).toHaveLength(1));

    panel._close();
    await expect(runs[0]).rejects.toMatchObject({ name: expect.not.stringContaining('Timeout') });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(host.logs.at('error')).toEqual([]);
    expect(host.notifications.shown).toEqual([]);
  });
});

describe('the Scratchpad', () => {
  async function open() {
    const view = host.webviews.views.find(({ id }) => id === VIEWS.SCRATCHPAD)!;
    await view._reveal();
    return view;
  }

  it('answers with the transformed text', async () => {
    const view = await open();
    expect(view.options).toMatchObject({ enableScripts: true });
    const answer = await ask(view, 'transform', { id: 'case.upper', input: 'abc' });
    expect(answer).toMatchObject({ ok: true, result: { output: 'ABC' } });
  });

  it.each([
    ['transform', { id: 'case.upper', input: ['abc'] }],
    ['copy', { text: 1 }],
    ['insert', {}],
  ])('refuses a request %s that the page does not send', async (method, params) => {
    host.editors._open({ text: 'abc' });
    expect(await ask(await open(), method, params)).toMatchObject({ ok: false });
    expect(refused()).toBe(1);
    expect(host.clipboard.writes).toEqual([]);
    expect(host.editors._text()).toBe('abc');
  });
});
