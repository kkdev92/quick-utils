import * as vscode from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMockTextEditor,
  createTestHost,
  type TestHost,
} from '@kkdev92/vscode-ext-kit/testing';
import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';

describe('Regex Tester subject sources', () => {
  let host: TestHost;

  beforeEach(async () => {
    host = createTestHost({ plan });
    host.webviews._addFile('media/webview/regex-tester.html', '<html></html>');
    await host.start();
    await host.commands.execute(COMMANDS.OPEN_REGEX_TESTER);
  });

  afterEach(async () => {
    await host.stop();
    vi.restoreAllMocks();
  });

  async function sendSelection(
    name: string,
    text: string,
    start: number,
    end: number
  ): Promise<void> {
    host.editors._open({
      uri: `file:/repo/${name}`,
      text,
      selections: [{ start: { line: 0, character: start }, end: { line: 0, character: end } }],
    });
    await (
      await host.commands.executeTextEditor(COMMANDS.TEST_SELECTION, host.editors.active!)
    ).settled;
  }

  it('delivers the latest selection after startup and reveals matches at their document offsets', async () => {
    host.webviews.panels[0]!._close();
    await sendSelection('first.txt', 'old', 0, 3);
    await sendSelection('next.txt', 'prefix: selected', 8, 16);
    const panel = host.webviews.panels[1]!;
    expect(host.webviews.panels).toHaveLength(2);
    expect(panel.posted).toHaveLength(0);
    panel._receive({ k: 'ev', event: 'ready', payload: null });
    expect(panel.posted).toEqual([
      {
        k: 'req',
        id: expect.any(String),
        method: 'setSubject',
        params: { name: 'next.txt', text: 'selected' },
      },
    ]);
    panel._receive({
      k: 'res',
      id: (panel.posted[0] as { id: string }).id,
      ok: true,
      result: null,
    });
    await host.commands.execute(COMMANDS.OPEN_REGEX_TESTER);
    expect(panel.posted).toHaveLength(1);

    const editor = createMockTextEditor(vi, 'prefix: selected');
    vi.mocked(vscode.workspace.openTextDocument).mockResolvedValue(
      editor.document as unknown as vscode.TextDocument
    );
    vi.mocked(vscode.window.showTextDocument).mockResolvedValue(
      editor as unknown as vscode.TextEditor
    );
    panel._receive({
      k: 'req',
      id: 'reveal',
      method: 'revealMatch',
      params: { index: 1, length: 3 },
    });
    await vi.waitFor(() =>
      expect(panel.posted).toContainEqual({ k: 'res', id: 'reveal', ok: true, result: null })
    );
    expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/repo/next.txt' })
    );
    expect(editor.selection.start.character).toBe(9);
    expect(editor.selection.end.character).toBe(12);
  });

  it('retries an unacknowledged selection when the page reloads, then stops replaying it', async () => {
    const panel = host.webviews.panels[0]!;
    panel._receive({ k: 'ev', event: 'ready', payload: null });
    await sendSelection('one.txt', 'subject', 0, 7);
    const first = panel.posted.at(-1) as { id: string };
    panel._setVisible(false);
    panel._setVisible(true);
    panel._receive({ k: 'ev', event: 'ready', payload: null });
    const next = panel.posted.at(-1) as { id: string };
    expect(panel.posted).toContainEqual({ k: 'cancel', id: first.id });
    expect(next).toMatchObject({ k: 'req', method: 'setSubject', params: { text: 'subject' } });
    expect(next.id).not.toBe(first.id);
    panel._receive({ k: 'res', id: next.id, ok: true, result: null });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const count = panel.posted.length;
    panel._setVisible(false);
    panel._setVisible(true);
    panel._receive({ k: 'ev', event: 'ready', payload: null });
    expect(panel.posted).toHaveLength(count);
  });

  it('refreshes a glob after its last file disappears and after another file appears', async () => {
    const panel = host.webviews.panels[0]!;
    const file = vscode.Uri.file('/repo/build.log');
    const find = vi.mocked(vscode.workspace.findFiles);
    find.mockResolvedValueOnce([file]).mockResolvedValueOnce([]).mockResolvedValueOnce([file]);
    vi.mocked(vscode.workspace.fs.readFile).mockResolvedValue(new TextEncoder().encode('log'));
    panel._receive({ k: 'req', id: 'glob', method: 'loadFromGlob', params: null });
    await vi.waitFor(() => expect(host.quickInput.inputBoxes).toHaveLength(1));
    host.quickInput.inputBoxes[0]!._type('**/*.log');
    host.quickInput.inputBoxes[0]!._accept();
    await vi.waitFor(() =>
      expect(panel.posted).toContainEqual(
        expect.objectContaining({
          k: 'res',
          id: 'glob',
          ok: true,
        })
      )
    );
    host.fileWatchers._emit('delete', file);
    await vi.waitFor(
      () =>
        expect(panel.posted).toContainEqual({
          k: 'ev',
          event: 'subject',
          payload: { name: '0 files', text: '' },
        }),
      { timeout: 3000 }
    );
    host.fileWatchers._emit('create', file);
    await vi.waitFor(
      () =>
        expect(panel.posted).toContainEqual(
          expect.objectContaining({
            k: 'ev',
            payload: expect.objectContaining({ text: expect.stringContaining('log') }),
          })
        ),
      { timeout: 3000 }
    );
  });

  it('follows the picked file outside the workspace and releases it on switch and close', async () => {
    const panel = host.webviews.panels[0]!;
    const picked = vscode.Uri.file('/elsewhere/[today].log');
    const next = vscode.Uri.file('/other/next.log');
    vi.mocked(vscode.window.showOpenDialog)
      .mockResolvedValueOnce([picked])
      .mockResolvedValueOnce([next]);
    const read = vi.mocked(vscode.workspace.fs.readFile);
    const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
    read.mockResolvedValue(bytes('first'));

    panel._receive({ k: 'req', id: '1', method: 'loadFromFile', params: null });
    await vi.waitFor(() =>
      expect(panel.posted).toContainEqual({
        k: 'res',
        id: '1',
        ok: true,
        result: { name: '[today].log', text: 'first' },
      })
    );
    expect(host.fileWatchers._watchedPatterns()).toContain('/elsewhere/*');

    read.mockClear();
    read.mockResolvedValue(bytes('replaced'));
    host.fileWatchers._emit('change', vscode.Uri.file('/elsewhere/t.log'));
    host.fileWatchers._emit('create', picked);
    await vi.waitFor(() =>
      expect(panel.posted).toContainEqual({
        k: 'ev',
        event: 'subject',
        payload: { name: '[today].log', text: 'replaced' },
      })
    );
    expect(read.mock.calls).toEqual([[picked]]);

    let completeRead!: (value: Uint8Array) => void;
    read.mockReturnValueOnce(
      new Promise<Uint8Array>((resolve) => {
        completeRead = resolve;
      })
    );
    host.fileWatchers._emit('change', picked);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    panel._receive({ k: 'req', id: '2', method: 'loadFromFile', params: null });
    await vi.waitFor(() =>
      expect(panel.posted).toContainEqual({
        k: 'res',
        id: '2',
        ok: true,
        result: { name: 'next.log', text: 'replaced' },
      })
    );
    expect(host.fileWatchers._watchedPatterns()).not.toContain('/elsewhere/*');
    completeRead(bytes('stale'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(panel.posted).not.toContainEqual(
      expect.objectContaining({
        payload: { name: '[today].log', text: 'stale' },
      })
    );
    panel._close();
    expect(host.fileWatchers._watchedPatterns()).toEqual(['**/.quick-utils.json']);
  });
});
