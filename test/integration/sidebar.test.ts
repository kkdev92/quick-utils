import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';
import {
  LOAD_MORE_ID,
  SettingsTarget,
  TreeItemChecked,
  type TreeDragAndDrop,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COMMANDS, CONFIG, EXTENSION_ID, VIEWS } from '../../src/core/constants';
import { HistoryTreeProvider } from '../../src/features/history';
import { plan } from '../../src/extension';
import { ToolsTreeProvider } from '../../src/features/tools';

describe('sidebar and workspace commands on the extension plan', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = createTestHost({ plan });
    await host.start();
  });
  afterEach(async () => {
    await host.stop();
  });

  function toolsView() {
    const view = host.treeViews.views.find(({ id }) => id === VIEWS.TOOLS);
    if (!(view?.source instanceof ToolsTreeProvider) || !view.options.dragAndDrop) {
      throw new Error('Tools tree or its drop handler is missing');
    }
    return { tools: view.source, drop: view.options.dragAndDrop as TreeDragAndDrop<TreeItemData> };
  }

  it('reorders favorites through the registered drop handler', async () => {
    const { tools, drop } = toolsView();
    const [first, second, third] = [
      COMMANDS.UPPER_CASE,
      COMMANDS.LOWER_CASE,
      COMMANDS.HASH,
    ] as const;
    for (const id of [first, second, third]) await tools.setFavorite(id, true);
    const target = tools.findItem(`favorite:${first}`);
    expect(target).toBeDefined();
    await drop.onDrop([`favorite:${third}`], target);
    const group = tools.findItem('group:favorites')!;
    expect(tools.getChildrenOf(group).map((item) => item.data?.command)).toEqual([
      third,
      first,
      second,
    ]);
    await drop.onDrop([`favorite:${second}`], tools.findItem(`favorite:${second}`));
    expect(tools.getChildrenOf(group).map((item) => item.data?.command)).toEqual([
      third,
      first,
      second,
    ]);
  });

  it('resets the category checkboxes as well as removing the Favorites group', async () => {
    const { tools } = toolsView();
    await tools.setFavorite(COMMANDS.HASH, true);
    host.notifications._respondWith(0);
    await host.commands.execute(COMMANDS.TOOLS_RESET_FAVORITES);
    expect(tools.findItem('group:favorites')).toBeUndefined();
    expect(tools.findItem(`tool:${COMMANDS.HASH}`)?.checkboxState).toBe(TreeItemChecked.Unchecked);
  });

  it('keeps both favorites when checkbox writes overlap', async () => {
    const { tools } = toolsView();
    await Promise.all([
      tools.setFavorite(COMMANDS.HASH, true),
      tools.setFavorite(COMMANDS.HMAC, true),
    ]);
    const group = tools.findItem('group:favorites')!;
    expect(tools.getChildrenOf(group).map((item) => item.data?.command)).toEqual([
      COMMANDS.HASH,
      COMMANDS.HMAC,
    ]);
  });

  it('loads the next history page through the command carried by the kit pagination row', async () => {
    await host.settings.update(
      EXTENSION_ID,
      CONFIG.HISTORY_PAGE_SIZE,
      10,
      SettingsTarget.Workspace
    );
    host.settings._fireChange([`${EXTENSION_ID}.${CONFIG.HISTORY_PAGE_SIZE}`]);
    host.editors._open({ text: '' });
    for (let i = 0; i < 11; i++) {
      await (
        await host.commands.executeTextEditor(COMMANDS.GENERATE_UUID, host.editors.active!)
      ).settled;
    }
    const history = host.treeViews.views.find(({ id }) => id === VIEWS.HISTORY)?.source;
    if (!(history instanceof HistoryTreeProvider)) throw new Error('History tree is missing');
    const more = history.getRoots().at(-1);
    expect(more).toMatchObject({
      id: LOAD_MORE_ID,
      command: { command: COMMANDS.HISTORY_LOAD_MORE },
    });
    await host.commands.execute(more!.command!.command);
    const visible = history.getRoots();
    expect(visible).toHaveLength(11);
    expect(visible.every((item) => item.data?.id === 'generate.uuidV4')).toBe(true);
  });

  it.each([
    [1, 'aXbc'],
    [2, 'aXc'],
  ] as const)('inserts Scratchpad output with selection end %i', async (end, expected) => {
    host.editors._open({
      text: 'abc',
      selections: [{ start: { line: 0, character: 1 }, end: { line: 0, character: end } }],
    });
    const view = host.webviews.views.find(({ id }) => id === VIEWS.SCRATCHPAD)!;
    await view._reveal();
    view._receive({ k: 'req', id: 'paste', method: 'insert', params: { text: 'X' } });
    await vi.waitFor(() =>
      expect(view.posted).toContainEqual({
        k: 'res',
        id: 'paste',
        ok: true,
        result: { inserted: true },
      })
    );
    expect(host.editors._text()).toBe(expected);
  });

  it('uses language overrides for JSON indentation in the target document', async () => {
    host.settings._set('editor', 'tabSize', 'globalValue', 4);
    host.settings._set('editor', 'tabSize', 'globalLanguageValue', 3, { languageId: 'json' });
    const input = '{"key":1}';
    host.editors._open({
      text: input,
      languageId: 'json',
      selections: [
        {
          start: { line: 0, character: 0 },
          end: { line: 0, character: input.length },
        },
      ],
    });
    await (
      await host.commands.executeTextEditor(COMMANDS.JSON_FORMAT, host.editors.active!)
    ).settled;
    expect(host.editors._text()).toBe('{\n   "key": 1\n}');
  });

  it.each([false, true])('checks the clipboard again before writing (changed %s)', async (changed) => {
    host.clipboard._set('abc');
    const pending = host.commands.execute(COMMANDS.TRANSFORM_CLIPBOARD);
    await vi.waitFor(() => expect(host.quickInput.quickPicks[0]?.visible).toBe(true));
    const picker = host.quickInput.quickPicks[0]!;
    if (changed) host.clipboard._set('newer');
    picker._accept(picker.items.filter((item) => 'value' in item && item.value === 'case.upper'));
    await pending;
    expect(host.clipboard.writes).toEqual(changed ? [] : ['ABC']);
    expect(await host.clipboard.readText()).toBe(changed ? 'newer' : 'ABC');
  });

  it('does not run a pipeline on a different selection after the picker opens', async () => {
    const word = (start: number) => ({
      start: { line: 0, character: start }, end: { line: 0, character: start + 2 },
    });
    host.editors._open({ text: 'ab de', selections: [word(0)] });
    const pending = await host.commands.executeTextEditor(COMMANDS.TRANSFORM_PIPELINE, host.editors.active!);
    const picker = host.quickInput.quickPicks[0]!;
    host.editors._select([word(3)]);
    picker._accept(picker.items.filter((item) => 'value' in item && item.value === 'case.upper'));
    await pending.settled;
    expect(host.editors._text()).toBe('ab de');
    expect(host.editors.undoStops).toEqual([]);
    expect(host.notifications.shown.at(-1)?.message).toContain('document or selection changed');
  });

  it('computes every pipeline stage for all selections in a single undo step', async () => {
    host.editors._open({
      text: 'ab de',
      selections: [0, 3].map((character) => ({
        start: { line: 0, character },
        end: { line: 0, character: character + 2 },
      })),
    });
    const pending = await host.commands.executeTextEditor(
      COMMANDS.TRANSFORM_PIPELINE,
      host.editors.active!
    );
    const picker = host.quickInput.quickPicks[0]!;
    picker._accept(
      picker.items.filter(
        (item) =>
          'value' in item &&
          (item.value === 'codec.base64Encode' || item.value === 'codec.urlEncode')
      )
    );
    await pending.settled;
    expect(host.editors._text()).toBe('YWI%3D ZGU%3D');
    expect(host.editors.undoStops).toEqual(['both']);
  });

  it('validates a workspace-relative glob and lets the user stop watching it', async () => {
    const pending = host.commands.execute(COMMANDS.WATCH_FILES);
    const box = host.quickInput.inputBoxes[0]!;
    try {
      box._type('../outside/*.log');
      box._accept();
      await vi.waitFor(() => expect(box.validationMessage).toBeTruthy());
      expect(host.progress.runs).toHaveLength(0);
      box._type('logs/**/*.log');
      box._accept();
      await vi.waitFor(() =>
        expect(host.fileWatchers._watchedPatterns()).toContain('logs/**/*.log')
      );
      expect(host.progress.runs[0]).toMatchObject({ location: 'notification', cancellable: true });
    } finally {
      box._hide();
      host.progress.runs[0]?.cancel();
      await pending;
    }
    expect(host.fileWatchers._watchedPatterns()).not.toContain('logs/**/*.log');
  });
});
