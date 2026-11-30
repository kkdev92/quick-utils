import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defineExtension, defineModule, Log } from '@kkdev92/vscode-ext-kit';
import { createMockExtensionContext } from '@kkdev92/vscode-ext-kit/testing';

import { Settings } from '../../src/core/config';
import { HistoryStorage } from '../../src/core/storage';
import type { HistoryEntry } from '../../src/core/types';
import { HistoryStore } from '../../src/features/history';

async function openHistory() {
  const context = createMockExtensionContext(vi);
  const app = defineExtension({
    name: 'History test',
    modules: [
      defineModule('history', (module) => {
        module.settings.add(Settings);
        module.storage.add(HistoryStorage);
      }),
    ],
    exports: {
      inject: { storage: HistoryStorage.token, config: Settings.token, log: Log },
      create: ({ storage, config, log }) => new HistoryStore(storage, config, log),
    },
  });
  const history = await app.activate(context);
  return { history, context, deactivate: app.deactivate };
}

const entry = (id: string): HistoryEntry => ({ id, kind: 'transform', timestamp: 1 });

describe('overlapping history mutations', () => {
  let fixture: Awaited<ReturnType<typeof openHistory>>;
  beforeEach(async () => {
    fixture = await openHistory();
  });
  afterEach(async () => {
    fixture.history.dispose();
    await fixture.deactivate();
  });

  it('keeps every entry in most-recent-first order', async () => {
    const { history } = fixture;
    await Promise.all([history.add(entry('first')), history.add(entry('second'))]);
    expect(history.getAll().map(({ id }) => id)).toEqual(['second', 'first']);
  });

  it('orders a clear between earlier and later additions', async () => {
    const { history } = fixture;
    await history.add(entry('before'));
    await Promise.all([history.add(entry('first')), history.clear(), history.add(entry('after'))]);
    expect(history.getAll().map(({ id }) => id)).toEqual(['after']);
  });

  it('lets the caller see a failed write while later additions still complete', async () => {
    const { history, context } = fixture;
    vi.mocked(context.globalState.update).mockRejectedValueOnce(new Error('Storage unavailable'));
    const failed = history.add(entry('lost'));
    const next = history.add(entry('saved'));
    await expect(failed).rejects.toThrow('Storage unavailable');
    await next;
    expect(history.getAll().map(({ id }) => id)).toEqual(['saved']);
  });
});
