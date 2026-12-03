/**
 * The Timeline view's Quick Utils source.
 *
 * The source is a second reading of the History log, so these run the provider
 * over a real `HistoryStore`. What is asserted is which recorded operations a
 * file's timeline gets, what each row says and offers, and when the view is
 * told to ask again. How the Timeline view draws a row is VS Code's.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';

import { defineExtension, defineModule, Log, type ActiveEditor } from '@kkdev92/vscode-ext-kit';
import { createMockExtensionContext } from '@kkdev92/vscode-ext-kit/testing';

import { Settings } from '../../src/core/config';
import { EXTENSION_NAME, TIMELINE } from '../../src/core/constants';
import { HistoryStorage } from '../../src/core/storage';
import type { HistoryEntry } from '../../src/core/types';
import { HistoryStore } from '../../src/features/history';
import {
  OperationTimeline,
  OperationTimelineItem,
  registerOperationTimeline,
  type OperationLog,
  type TimelineLabels,
} from '../../src/features/timeline';
import { fileField } from '../../src/features/transform';

const NOTES = 'file:///work/notes.md';
const OTHER = 'file:///work/other.md';

/** The provider only asks a URI for its string form. */
const asUri = (value: string): vscode.Uri => ({ toString: () => value }) as unknown as vscode.Uri;

/** Names an operation after its id, and lets the case transforms be applied again. */
const labels: TimelineLabels = {
  labelFor: (entry) => `label:${entry.id}`,
  canReapply: (id) => id.startsWith('case.'),
};

async function openHistory(): Promise<{ history: HistoryStore; deactivate: () => Promise<void> }> {
  const context = createMockExtensionContext(vi);
  const app = defineExtension({
    name: 'Timeline test',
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
  return { history, deactivate: app.deactivate };
}

let history: HistoryStore;
let deactivate: () => Promise<void>;
let timeline: OperationTimeline;

beforeEach(async () => {
  ({ history, deactivate } = await openHistory());
  timeline = new OperationTimeline(history, labels);
});

afterEach(async () => {
  timeline.dispose();
  history.dispose();
  await deactivate();
});

/** The rows a file's timeline gets. */
const rowsFor = (uri: string): readonly vscode.TimelineItem[] =>
  timeline.provideTimeline(asUri(uri)).items;

describe("a file's timeline", () => {
  it('lists the operations recorded for that file, newest first', async () => {
    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 100, uri: NOTES });
    await history.add({ id: 'case.lower', kind: 'transform', timestamp: 200, uri: OTHER });
    await history.add({ id: 'json.format', kind: 'json', timestamp: 300, uri: NOTES });

    expect(rowsFor(NOTES).map((row) => [row.label, row.timestamp])).toEqual([
      ['label:json.format', 300],
      ['label:case.upper', 100],
    ]);
  });

  it('leaves out an operation that was recorded without a location', async () => {
    // The clipboard, an untitled document, or an entry written before entries
    // carried a URI.
    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 100, file: 'notes.md' });

    expect(rowsFor(NOTES)).toEqual([]);
  });

  it('has no rows for a file nothing was recorded against', async () => {
    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 100, uri: NOTES });

    expect(rowsFor(OTHER)).toEqual([]);
  });

  it("carries the entry on the row, for the row's commands to read", async () => {
    const entry: HistoryEntry = {
      id: 'hash.sha256',
      kind: 'hash',
      timestamp: 100,
      file: 'notes.md',
      uri: NOTES,
      output: '9f86d081',
    };
    await history.add(entry);

    const [row] = rowsFor(NOTES);
    expect(row).toBeInstanceOf(OperationTimelineItem);
    expect((row as OperationTimelineItem).data).toEqual(entry);
  });

  it('draws the icon of the kind of operation', async () => {
    await history.add({ id: 'hash.sha256', kind: 'hash', timestamp: 100, uri: NOTES });

    expect((rowsFor(NOTES)[0]?.iconPath as vscode.ThemeIcon).id).toBe('key');
  });

  it('shows a recorded output beside the name: its first line, shortened', async () => {
    const long = 'x'.repeat(70);
    await history.add({ id: 'a', kind: 'generate', timestamp: 100, uri: NOTES, output: 'short' });
    await history.add({ id: 'b', kind: 'generate', timestamp: 200, uri: NOTES, output: 'first\r\nsecond' });
    await history.add({ id: 'c', kind: 'generate', timestamp: 300, uri: NOTES, output: long });
    await history.add({ id: 'd', kind: 'transform', timestamp: 400, uri: NOTES });

    const descriptions = Object.fromEntries(
      rowsFor(NOTES).map((row) => [(row as OperationTimelineItem).data.id, row.description])
    );
    expect(descriptions).toEqual({
      a: 'short',
      b: 'first',
      c: `${'x'.repeat(59)}…`,
      d: undefined,
    });
  });

  it('keeps the whole output for the hover, and leaves the file name out of it', async () => {
    await history.add({
      id: 'hash.sha256',
      kind: 'hash',
      timestamp: 100,
      file: 'notes.md',
      uri: NOTES,
      output: 'first\nsecond',
    });

    const hover = (rowsFor(NOTES)[0]?.tooltip as vscode.MarkdownString).value;
    expect(hover).toContain('**label:hash.sha256**');
    expect(hover).toContain('first\nsecond');
    // Every row in a file's timeline is about that file.
    expect(hover).not.toContain('notes.md');
  });

  it('says what a row offers through its context value', async () => {
    await history.add({ id: 'generate.lorem', kind: 'generate', timestamp: 100, uri: NOTES });
    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 200, uri: NOTES });
    await history.add({ id: 'hash.sha256', kind: 'hash', timestamp: 300, uri: NOTES, output: 'ab' });
    await history.add({ id: 'case.lower', kind: 'transform', timestamp: 400, uri: NOTES, output: 'ab' });

    const offers = Object.fromEntries(
      rowsFor(NOTES).map((row) => [(row as OperationTimelineItem).data.id, row.contextValue])
    );
    expect(offers).toEqual({
      'generate.lorem': TIMELINE.ITEM,
      'case.upper': `${TIMELINE.ITEM}${TIMELINE.REAPPLY}`,
      'hash.sha256': `${TIMELINE.ITEM}${TIMELINE.OUTPUT}`,
      'case.lower': `${TIMELINE.ITEM}${TIMELINE.REAPPLY}${TIMELINE.OUTPUT}`,
    });
  });

  it('gives operations recorded in the same millisecond different ids', async () => {
    for (const id of ['a', 'b', 'c']) {
      await history.add({ id, kind: 'transform', timestamp: 500, uri: NOTES });
    }

    const ids = rowsFor(NOTES).map((row) => row.id);
    expect(ids.every((id) => typeof id === 'string')).toBe(true);
    expect(new Set(ids).size).toBe(3);
  });

  it("keeps a row's id when a newer operation lands in the same millisecond", async () => {
    await history.add({ id: 'a', kind: 'transform', timestamp: 500, uri: NOTES });
    await history.add({ id: 'b', kind: 'transform', timestamp: 500, uri: NOTES });
    const idOf = (operation: string): string | undefined =>
      rowsFor(NOTES).find((row) => (row as OperationTimelineItem).data.id === operation)?.id;
    const before = { a: idOf('a'), b: idOf('b') };

    await history.add({ id: 'c', kind: 'transform', timestamp: 500, uri: NOTES });

    expect({ a: idOf('a'), b: idOf('b') }).toEqual(before);
  });
});

describe('telling the Timeline view to ask again', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('signals every timeline when an operation is recorded', async () => {
    const asked = vi.fn();
    timeline.onDidChangeTimeline(asked);

    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 100, uri: NOTES });

    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledWith(undefined);
  });

  it('signals once more for a burst of operations, not once for each', async () => {
    const asked = vi.fn();
    timeline.onDidChangeTimeline(asked);

    for (const id of ['a', 'b', 'c', 'd']) {
      await history.add({ id, kind: 'transform', timestamp: 100, uri: NOTES });
    }
    expect(asked).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(250);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('signals when History is cleared', async () => {
    await history.add({ id: 'case.upper', kind: 'transform', timestamp: 100, uri: NOTES });
    await vi.advanceTimersByTimeAsync(250);
    const asked = vi.fn();
    timeline.onDidChangeTimeline(asked);

    await history.clear();

    expect(asked).toHaveBeenCalledTimes(1);
    expect(rowsFor(NOTES)).toEqual([]);
  });

  it('stops signalling once disposed, a pending signal included', async () => {
    const asked = vi.fn();
    timeline.onDidChangeTimeline(asked);
    await history.add({ id: 'a', kind: 'transform', timestamp: 100, uri: NOTES });
    await history.add({ id: 'b', kind: 'transform', timestamp: 100, uri: NOTES });
    asked.mockClear();

    timeline.dispose();
    await vi.advanceTimersByTimeAsync(250);
    await history.add({ id: 'c', kind: 'transform', timestamp: 100, uri: NOTES });
    await vi.advanceTimersByTimeAsync(250);

    expect(asked).not.toHaveBeenCalled();
  });
});

describe('adding the source to the Timeline view', () => {
  const register = vi.mocked(vscode.workspace.registerTimelineProvider);

  beforeEach(() => {
    register.mockClear();
  });

  it('registers one provider for every scheme, under the id the menus match on', () => {
    const source = registerOperationTimeline(history, labels);

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.slice(0, 3)).toEqual([TIMELINE.SOURCE, EXTENSION_NAME, '*']);
    expect(register.mock.calls[0]?.[3]).toBeInstanceOf(OperationTimeline);
    source.dispose();
  });

  it('removes the source and stops listening to the log when disposed', () => {
    const stop = vi.fn();
    const log: OperationLog = { getAll: () => [], onDidChange: () => ({ dispose: stop }) };

    const source = registerOperationTimeline(log, labels);
    const registration = register.mock.results[0]?.value as vscode.Disposable;
    expect(registration.dispose).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();

    source.dispose();

    expect(registration.dispose).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops listening to the log when VS Code refuses the registration', () => {
    const stop = vi.fn();
    const log: OperationLog = { getAll: () => [], onDidChange: () => ({ dispose: stop }) };
    register.mockImplementationOnce(() => {
      throw new Error(`Timeline Provider ${TIMELINE.SOURCE} already exists.`);
    });

    expect(() => registerOperationTimeline(log, labels)).toThrow(/already exists/u);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('what an operation records about its file', () => {
  const editorAt = (location: ReturnType<ActiveEditor['location']>): ActiveEditor =>
    ({ location: () => location }) as unknown as ActiveEditor;

  it('records the basename for History and the whole URI for the timeline', () => {
    const uri = { scheme: 'file', path: '/c:/work/notes.md', fsPath: 'c:\\work\\notes.md', toString: () => 'file:///c%3A/work/notes.md' };

    expect(fileField(editorAt({ fsPath: uri.fsPath, uri }))).toEqual({
      file: 'notes.md',
      uri: 'file:///c%3A/work/notes.md',
    });
  });

  it('records nothing for a document without a location', () => {
    expect(fileField(editorAt(undefined))).toEqual({});
  });
});
