import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickItem } from '@kkdev92/vscode-ext-kit';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';
import { COMMANDS, STORAGE } from '../../src/core/constants';
import { plan } from '../../src/extension';

const range = (start: number, end: number) => ({
  start: { line: 0, character: start }, end: { line: 0, character: end },
});

describe('transform recipes', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = createTestHost({ plan });
    await host.start();
    host.editors._open({ text: 'ab de', selections: [range(0, 2), range(3, 5)] });
  });
  afterEach(async () => { await host.stop(); });

  /** Queues the rows to choose, one for each picker to come. */
  function choose(...values: unknown[]) {
    for (const value of values) {
      host.quickInput._respondWith((row: PickItem<unknown>) => row.value === value);
    }
  }

  async function run() {
    await (await host.commands.executeTextEditor(COMMANDS.TRANSFORM_RECIPES, host.editors.active!)).settled;
  }

  /** The recipe is there already, and gets chosen from the list. */
  async function save(ids: string[]) {
    const recipe = { name: 'Example', steps: ids.map((id) => ({ id, enabled: true })) };
    await host.storage.workspace.update(STORAGE.RECIPES, { v: 1, value: [recipe] });
    host.quickInput._respondWith(recipe.name);
  }

  it('saves a reordered draft without text, previews it, and applies once across selections', async () => {
    choose(undefined, 'add', 'codec.urlEncode', 'add', 'codec.base64Encode', 1, 'up', 'save');
    host.quickInput._respondWith('Example');
    await run();

    const recipe = { name: 'Example', steps: [
      { id: 'codec.base64Encode', enabled: true }, { id: 'codec.urlEncode', enabled: true },
    ] };
    expect(host.storage.workspace.get(STORAGE.RECIPES)).toEqual({ v: 1, value: [recipe] });
    expect(host.editors._text()).toBe('ab de');
    host.quickInput._respondWith('Example');
    choose('preview');
    host.notifications._respondWith(0);
    await run();
    expect(host.editors._text()).toBe('YWI%3D ZGU%3D');
    expect(host.editors.undoStops).toEqual(['both']);
  });

  it('offers the log when a recipe could not be saved, and ends without waiting for an answer', async () => {
    vi.spyOn(host.storage.workspace, 'update').mockRejectedValueOnce(new Error('disk full'));
    let press!: (index: number) => void;
    const show = vi.spyOn(host.notifications, 'show')
      .mockReturnValueOnce(new Promise((resolve) => { press = resolve; }));
    choose(undefined, 'add', 'case.upper', 'save');
    host.quickInput._respondWith('Example');
    await run();

    expect(show).toHaveBeenCalledOnce();
    expect(host.logChannel.shown).toEqual([]);
    press(0);
    await vi.waitFor(() => expect(host.logChannel.shown).toHaveLength(1));
    expect(host.logs.at('error').map((entry) => entry.message)).toEqual(['Recipe write failed']);
  });

  it('stops expanding recipes before preview and counts all selections together', async () => {
    // Both inputs start at two characters. Each fits the budget even after
    // 21 doublings, but their combined length exceeds it at the final step.
    await save(Array<string>(21).fill('codec.hexEncode'));
    host.notifications._respondWith(0);
    choose('preview');
    await run();
    expect(host.notifications.shown.at(-1)?.message).toContain('Recipe size limit');
    expect(host.editors._text()).toBe('ab de');
    expect(host.editors.undoStops).toEqual([]);
    expect(host.storage.workspace.get(STORAGE.LAST_TRANSFORM)).toBeUndefined();
  });

  it('does not partially apply a failing stage', async () => {
    host.editors._open({ text: '{} bad', selections: [range(0, 2), range(3, 6)] });
    await save(['json.format', 'case.upper']);
    choose('preview');
    await run();
    expect(host.notifications.shown.at(-1)?.message).toContain('Stage 1');
    expect(host.editors._text()).toBe('{} bad');
    expect(host.editors.undoStops).toEqual([]);
  });

  it('refuses to apply to a different document version after confirmation', async () => {
    await save(['case.upper']);
    const show = host.notifications.show.bind(host.notifications);
    vi.spyOn(host.notifications, 'show').mockImplementationOnce((...args) => {
      const reply = show(...args);
      host.editors._edit([{ range: range(0, 0), text: 'NEW ' }]);
      return reply;
    });
    host.notifications._respondWith(0);
    choose('preview');
    await run();
    expect(host.editors._text()).toBe('NEW ab de');
    expect(host.notifications.shown.at(-1)?.message).toContain('document or selection changed');
    expect(host.storage.workspace.get(STORAGE.LAST_TRANSFORM)).toBeUndefined();
  });

  it('lets the user cancel the preview without editing or updating history', async () => {
    await save(['case.upper']);
    choose('preview');
    await run();
    expect(host.notifications.shown.at(-1)?.message).toContain('2 selections');
    expect(host.editors._text()).toBe('ab de');
    expect(host.editors.undoStops).toEqual([]);
    expect(host.storage.global.get(STORAGE.HISTORY)).toBeUndefined();
  });

  it('does not silently skip a missing transform', async () => {
    await save(['old.transform', 'case.upper']);
    choose('preview');
    host.quickInput._respondWith(undefined);
    await run();
    expect(host.notifications.shown.at(-1)?.message).toContain('old.transform');
    expect(host.editors._text()).toBe('ab de');
  });
});
