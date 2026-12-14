import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';
import { COMMANDS, STORAGE } from '../../src/core/constants';
import { plan } from '../../src/extension';

const range = (start: number, end: number) => ({
  start: { line: 0, character: start }, end: { line: 0, character: end },
});

describe('transform recipes', () => {
  let host: TestHost;
  let nextPick: number;
  beforeEach(async () => {
    host = createTestHost({ plan });
    await host.start();
    host.editors._open({ text: 'ab de', selections: [range(0, 2), range(3, 5)] });
    nextPick = 0;
  });
  afterEach(async () => { await host.stop(); });

  async function pick(value: unknown) {
    const index = nextPick++;
    await vi.waitFor(() => expect(host.quickInput.quickPicks[index]?.visible).toBe(true));
    const picker = host.quickInput.quickPicks[index]!;
    const item = picker.items.find((row) => 'value' in row && row.value === value);
    if (!item) throw new Error('Missing choice in ' + picker.items.map((row) => row.label).join(', '));
    picker._accept([item]);
  }

  function start() {
    return host.commands.executeTextEditor(COMMANDS.TRANSFORM_RECIPES, host.editors.active!);
  }

  async function chooseSaved(ids: string[]) {
    const recipe = { name: 'Example', steps: ids.map((id) => ({ id, enabled: true })) };
    await host.storage.workspace.update(STORAGE.RECIPES, { v: 1, value: [recipe] });
    const call = await start();
    await vi.waitFor(() => expect(host.quickInput.quickPicks[nextPick]?.visible).toBe(true));
    const picker = host.quickInput.quickPicks[nextPick++]!;
    picker._accept([picker.items.find((item) => item.label === recipe.name)!]);
    return call;
  }

  it('saves a reordered draft without text, previews it, and applies once across selections', async () => {
    const draft = await start();
    await pick(undefined);
    await pick('add');
    await pick('codec.urlEncode');
    await pick('add');
    await pick('codec.base64Encode');
    await pick(1);
    await pick('up');
    await pick('save');
    await vi.waitFor(() => expect(host.quickInput.inputBoxes[0]?.visible).toBe(true));
    const input = host.quickInput.inputBoxes[0]!;
    input._type('Example');
    input._accept();
    await draft.settled;

    const recipe = { name: 'Example', steps: [
      { id: 'codec.base64Encode', enabled: true }, { id: 'codec.urlEncode', enabled: true },
    ] };
    expect(host.storage.workspace.get(STORAGE.RECIPES)).toEqual({ v: 1, value: [recipe] });
    expect(host.editors._text()).toBe('ab de');
    const run = await start();
    await vi.waitFor(() => expect(host.quickInput.quickPicks[nextPick]?.visible).toBe(true));
    const picker = host.quickInput.quickPicks[nextPick++]!;
    picker._accept([picker.items.find((item) => item.label === recipe.name)!]);
    host.notifications._respondWith(0);
    await pick('preview');
    await run.settled;
    expect(host.editors._text()).toBe('YWI%3D ZGU%3D');
    expect(host.editors.undoStops).toEqual(['both']);
  });

  it('stops expanding recipes before preview and counts all selections together', async () => {
    // Both inputs start at two characters. Each fits the budget even after
    // 21 doublings, but their combined length exceeds it at the final step.
    const call = await chooseSaved(Array<string>(21).fill('codec.hexEncode'));
    host.notifications._respondWith(0);
    await pick('preview');
    await call.settled;
    expect(host.notifications.shown.at(-1)?.message).toContain('Recipe size limit');
    expect(host.editors._text()).toBe('ab de');
    expect(host.editors.undoStops).toEqual([]);
    expect(host.storage.workspace.get(STORAGE.LAST_TRANSFORM)).toBeUndefined();
  });

  it('does not partially apply a failing stage', async () => {
    host.editors._open({ text: '{} bad', selections: [range(0, 2), range(3, 6)] });
    const call = await chooseSaved(['json.format', 'case.upper']);
    await pick('preview');
    await call.settled;
    expect(host.notifications.shown.at(-1)?.message).toContain('Stage 1');
    expect(host.editors._text()).toBe('{} bad');
    expect(host.editors.undoStops).toEqual([]);
  });

  it('refuses to apply to a different document version after confirmation', async () => {
    const call = await chooseSaved(['case.upper']);
    const show = host.notifications.show.bind(host.notifications);
    vi.spyOn(host.notifications, 'show').mockImplementationOnce((...args) => {
      const reply = show(...args);
      host.editors._edit([{ range: range(0, 0), text: 'NEW ' }]);
      return reply;
    });
    host.notifications._respondWith(0);
    await pick('preview');
    await call.settled;
    expect(host.editors._text()).toBe('NEW ab de');
    expect(host.notifications.shown.at(-1)?.message).toContain('document or selection changed');
    expect(host.storage.workspace.get(STORAGE.LAST_TRANSFORM)).toBeUndefined();
  });

  it('lets the user cancel the preview without editing or updating history', async () => {
    const call = await chooseSaved(['case.upper']);
    await pick('preview');
    await call.settled;
    expect(host.notifications.shown.at(-1)?.message).toContain('2 selections');
    expect(host.editors._text()).toBe('ab de');
    expect(host.editors.undoStops).toEqual([]);
    expect(host.storage.global.get(STORAGE.HISTORY)).toBeUndefined();
  });

  it('does not silently skip a missing transform', async () => {
    const call = await chooseSaved(['old.transform', 'case.upper']);
    await pick('preview');
    await vi.waitFor(() => expect(host.quickInput.quickPicks[nextPick]?.visible).toBe(true));
    expect(host.notifications.shown.at(-1)?.message).toContain('old.transform');
    host.quickInput.quickPicks[nextPick]!._hide();
    await call.settled;
    expect(host.editors._text()).toBe('ab de');
  });
});
