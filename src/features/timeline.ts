/**
 * Recorded operations in the Timeline view.
 *
 * The History view answers "what did I run". The Timeline view answers "what
 * happened to this file", so an operation that ran against a file belongs
 * there too: the file's timeline gets a Quick Utils source next to its saves
 * and commits, saying which transform, generator or digest ran and when.
 *
 * It is a second reading of the History log, not a second log. The only thing
 * stored for it is the document's URI on each entry, which is why clearing
 * History empties the source and `quickUtils.historySize` caps it, and why an
 * operation recorded before entries carried a URI is not listed.
 *
 * Registered through the managed raw escape hatch for the reason `hover.ts`
 * gives: the framework has no declaration for a timeline provider, and the
 * registration is still owned by the module and released with it.
 */

import * as vscode from 'vscode';
import { throttle } from '@kkdev92/vscode-ext-kit';

import { EXTENSION_NAME, TIMELINE } from '../core/constants';
import type { HistoryEntry } from '../core/types';
import { KIND_ICONS, entryTooltip } from './history';

/** The part of the History log a timeline reads. */
export interface OperationLog {
  /** Every entry, most recent first. */
  getAll(): readonly HistoryEntry[];
  /** Fires after the log changed. */
  readonly onDidChange: vscode.Event<unknown>;
}

/** What turns an entry into a row. */
export interface TimelineLabels {
  /** The operation's name, in the display language. */
  labelFor(entry: HistoryEntry): string;
  /** Whether the operation is one "Apply Again" can run. */
  canReapply(id: string): boolean;
}

/** Longest output preview shown beside a row's name. */
const MAX_PREVIEW = 60;

/**
 * A timeline row.
 *
 * `data` carries the entry, as a History row does. VS Code hands a row's
 * commands the object the provider returned, so the commands read the entry
 * from it and look nothing up.
 */
export class OperationTimelineItem extends vscode.TimelineItem {
  constructor(
    label: string,
    readonly data: HistoryEntry
  ) {
    super(label, data.timestamp);
  }
}

/** The first line of an output, shortened to fit beside a name. */
function preview(output: string): string {
  const firstLine = output.split(/\r?\n/u, 1)[0]?.trim() ?? '';
  return firstLine.length > MAX_PREVIEW ? `${firstLine.slice(0, MAX_PREVIEW - 1)}…` : firstLine;
}

/** Provides the operations recorded against the file a timeline is shown for. */
export class OperationTimeline implements vscode.TimelineProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<undefined>();
  private readonly subscription: vscode.Disposable;

  /**
   * Throttled for the reason the History view's refresh is: a multi-cursor
   * operation writes once per invocation, and the Timeline view asks again on
   * every signal.
   */
  private readonly signal = throttle(() => {
    // Every file's timeline, rather than the one that changed: clearing
    // History changes them all, and the view only asks about the file it shows.
    this.emitter.fire(undefined);
  }, 250);

  readonly onDidChangeTimeline: vscode.Event<undefined> = this.emitter.event;

  constructor(
    private readonly log: OperationLog,
    private readonly labels: TimelineLabels
  ) {
    this.subscription = this.log.onDidChange(() => {
      this.signal();
    });
  }

  /**
   * Every operation recorded for `uri`, newest first.
   *
   * The request's limit and cursor are not read. The log is capped by
   * `quickUtils.historySize`, so the whole answer is small, and VS Code allows
   * a provider to return more than it was asked for.
   */
  provideTimeline(uri: vscode.Uri): vscode.Timeline {
    const key = uri.toString();
    const oldestFirst = this.log
      .getAll()
      .filter((entry) => entry.uri === key)
      .reverse();

    // Two operations can land in one millisecond, and a row without an id is
    // identified by its timestamp. Numbered from the oldest, so a row keeps its
    // id when a newer operation is recorded.
    const seen = new Map<number, number>();
    const items = oldestFirst.map((entry) => {
      const ordinal = seen.get(entry.timestamp) ?? 0;
      seen.set(entry.timestamp, ordinal + 1);
      return this.toItem(entry, `${String(entry.timestamp)}:${String(ordinal)}`);
    });

    return { items: items.reverse() };
  }

  dispose(): void {
    this.signal.cancel();
    this.subscription.dispose();
    this.emitter.dispose();
  }

  private toItem(entry: HistoryEntry, id: string): OperationTimelineItem {
    const label = this.labels.labelFor(entry);
    const item = new OperationTimelineItem(label, entry);
    item.id = id;
    item.iconPath = new vscode.ThemeIcon(KIND_ICONS[entry.kind]);
    item.tooltip = entryTooltip(label, entry);
    const shown = entry.output === undefined ? '' : preview(entry.output);
    if (shown.length > 0) {
      item.description = shown;
    }
    // Drives the `when` clauses on the row's buttons and menu items.
    item.contextValue =
      TIMELINE.ITEM +
      (this.labels.canReapply(entry.id) ? TIMELINE.REAPPLY : '') +
      (entry.output === undefined ? '' : TIMELINE.OUTPUT);
    return item;
  }
}

/**
 * Adds the Quick Utils source to the Timeline view.
 *
 * For every scheme: an operation runs against whatever document the editor
 * shows, and a file with nothing recorded simply gets no rows. The returned
 * disposable removes the source and stops listening to the log.
 */
export function registerOperationTimeline(
  log: OperationLog,
  labels: TimelineLabels
): vscode.Disposable {
  const provider = new OperationTimeline(log, labels);
  let registration: vscode.Disposable;
  try {
    registration = vscode.workspace.registerTimelineProvider(
      TIMELINE.SOURCE,
      EXTENSION_NAME,
      '*',
      provider
    );
  } catch (error) {
    // VS Code refuses a second provider under the same id. The provider is
    // already listening to the log by then, and nothing else would stop it.
    provider.dispose();
    throw error;
  }
  return {
    dispose: (): void => {
      registration.dispose();
      provider.dispose();
    },
  };
}
