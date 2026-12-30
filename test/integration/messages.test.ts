/**
 * Text that the extension did not write, where VS Code looks for links.
 *
 * In a notification, a progress notification and the detail of a language
 * status item, VS Code draws `[label](target)` as a link, and the target can be
 * a command. The files of a folder come with it, names included, so none of
 * that text may put a link there under the name of this extension.
 */

import * as vscode from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PickItem } from '@kkdev92/vscode-ext-kit';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';

/** Short enough for the JSON parser to repeat all of it in its message. */
const LINK = '[a](command:x)';

/** What VS Code looks for in those texts. */
const LINK_IN_MESSAGE = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;

describe('text from a file in a message', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = createTestHost({ plan });
    await host.start();
  });
  afterEach(async () => {
    await host.stop();
  });

  /** Runs a command on an editor that has the link selected. */
  async function onLink(command: string): Promise<void> {
    host.editors._open({
      text: LINK,
      selections: [{ start: { line: 0, character: 0 }, end: { line: 0, character: LINK.length } }],
    });
    await (await host.commands.executeTextEditor(command, host.editors.active!)).settled;
  }

  /** It reads as the text does, and holds no link. */
  function expectText(message: string): void {
    expect(message.replaceAll('\u200b', '')).toContain(LINK);
    expect(message).not.toMatch(LINK_IN_MESSAGE);
  }

  /** The same for the one notification there is, which starts with `start`. */
  function expectPlain(start: string): void {
    expect(host.notifications.shown).toHaveLength(1);
    const message = host.notifications.shown[0]?.message ?? '';
    expect(message.startsWith(start)).toBe(true);
    expectText(message);
  }

  it('looks for links as VS Code does', () => {
    expect(`"${LINK}" is not valid JSON`).toMatch(LINK_IN_MESSAGE);
  });

  it('shows the name of a snippet as text', async () => {
    const workspace = vscode.workspace as unknown as {
      workspaceFolders: unknown;
      fs: { readFile: ReturnType<typeof vi.fn> };
    };
    const folders = workspace.workspaceFolders;
    const snippet = { name: LINK, body: 'x' };
    workspace.workspaceFolders = [{ uri: vscode.Uri.file('/repo'), name: 'repo', index: 0 }];
    workspace.fs.readFile.mockResolvedValue(
      new TextEncoder().encode(JSON.stringify({ snippets: [snippet, snippet] }))
    );
    try {
      await host.commands.execute(COMMANDS.RELOAD_PRESETS);
    } finally {
      workspace.workspaceFolders = folders;
    }
    expectPlain('.quick-utils.json could not be read');
  });

  it('shows the selection as text when it is not JSON', async () => {
    await onLink(COMMANDS.JSON_FORMAT);
    expectPlain('Format JSON failed');
  });

  it('shows the clipboard as text when it is not JSON', async () => {
    host.clipboard._set(LINK);
    host.quickInput._respondWith((row: PickItem<unknown>) => row.value === 'json.format');
    await host.commands.execute(COMMANDS.TRANSFORM_CLIPBOARD);
    expectPlain('Format JSON failed');
  });

  it('shows the selection as text when a stage of a pipeline fails', async () => {
    host.quickInput._respondWith(['Format JSON']);
    await onLink(COMMANDS.TRANSFORM_PIPELINE);
    expectPlain('Stage 1 (Format JSON) failed');
  });

  it('shows the document as text in the JSON status', async () => {
    // The status is worked out as the extension starts, for the open document.
    const opened = createTestHost({ plan });
    opened.editors._open({ text: LINK, languageId: 'json' });
    await opened.start();
    const status = opened.languageStatus.items.find((item) => item.id === 'quickUtils.json');
    expect(status?.severity).toBe('error');
    expectText(status?.detail ?? '');
    await opened.stop();
  });

  it('shows the name of a file as text while the Regex Tester reads it', async () => {
    const file = vscode.Uri.file(`/repo/${LINK}.log`);
    vi.mocked(vscode.window.showOpenDialog).mockResolvedValueOnce([file]);
    vi.mocked(vscode.workspace.findFiles).mockResolvedValueOnce([file]);
    vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(new TextEncoder().encode('log'));
    host.webviews._addFile('media/webview/regex-tester.html', '<html></html>');
    await host.commands.execute(COMMANDS.OPEN_REGEX_TESTER);
    const panel = host.webviews.panels[0]!;
    host.quickInput._respondWith('**/*.log');
    for (const method of ['loadFromFile', 'loadFromGlob']) {
      panel._receive({ k: 'req', id: method, method, params: null });
      await vi.waitFor(() =>
        expect(panel.posted).toContainEqual(
          expect.objectContaining({ k: 'res', id: method, ok: true })
        )
      );
    }
    const said = host.progress.runs.flatMap((run) => run.reports.map((report) => report.message ?? ''));
    expect(said).toHaveLength(2);
    for (const message of said) {
      expectText(message);
    }
  });
});
