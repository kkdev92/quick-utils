/**
 * Applying transforms to the editor.
 *
 * Outputs are computed for every selection *before* any edit is applied, so a
 * transform that rejects its input (decoding prose as Base64, reformatting
 * broken JSON) reports the problem with the document untouched. Transforming
 * inside the edit callback would leave the first selections changed and the
 * rest not.
 */

import {
  plainText,
  toPickItem,
  toPickSeparator,
  withTiming,
  type ActiveEditor,
  type ClipboardService,
  type LocalizationService,
  type PickItem,
  type PickSeparator,
  type SettingsScope,
  type StatusBarService,
  type TypedStorage,
} from '@kkdev92/vscode-ext-kit';
import { RetryExhaustedError, retry } from '@kkdev92/vscode-ext-kit/retry';

import { translatable } from '../core/i18n';
import { documentScope } from '../core/config';
import type { Services } from '../core/services';
import type { TransformRegistry } from '../core/transforms';
import type { TransformDescriptor, TransformKind } from '../core/types';
import type { HistoryStore } from './history';
import { captureEditTarget, warnTargetChanged } from './editTarget';

/** A direct transform needs no picker, clipboard, or active editor lookup. */
interface DirectTransformContext extends Pick<Services, 'logger' | 'notify' | 'l10n'> {
  registry: TransformRegistry;
  history: HistoryStore;
  /** Last applied transform id, backing "Apply Again". */
  lastTransform: TypedStorage<string | undefined>;
  /** Short-lived confirmations, in the corner. */
  status: StatusBarService;
}

export type TransformContext = DirectTransformContext & Services;

/** Group headings in the transform picker, in display order. */
const GROUP_LABELS: Record<TransformKind, string> = {
  case: translatable('Change Case'),
  codec: translatable('Encode / Decode'),
  lines: translatable('Lines'),
  json: translatable('JSON'),
};

const GROUP_ORDER: readonly TransformKind[] = ['case', 'codec', 'lines', 'json'];

/** Builds the grouped picker list. Separators keep the filter box matching on names alone. */
export function buildPickEntries(
  l10n: LocalizationService,
  registry: TransformRegistry
): (PickItem<string> | PickSeparator)[] {
  const entries: (PickItem<string> | PickSeparator)[] = [];
  for (const kind of GROUP_ORDER) {
    const inGroup = registry.all.filter((transform) => transform.kind === kind);
    if (inGroup.length === 0) {
      continue;
    }
    entries.push(toPickSeparator(l10n.t(GROUP_LABELS[kind])));
    for (const transform of inGroup) {
      entries.push(
        toPickItem(transform.id, { label: l10n.t(transform.label), icon: transform.icon })
      );
    }
  }
  return entries;
}

/** Asks which transform to apply, then applies it. */
export async function pickAndTransform(
  context: TransformContext,
  editor: ActiveEditor
): Promise<void> {
  const isCurrent = captureEditTarget(editor, 'all');
  const picked = await context.ask.one(buildPickEntries(context.l10n, context.registry), {
    placeHolder: context.l10n.t('Select a transform'),
  });
  if (picked === undefined) {
    return;
  }

  if (!isCurrent()) {
    return warnTargetChanged(context);
  }
  await applyTransformById(context, editor, picked.value);
}

/** Applies a transform named by id — the path every per-transform command takes. */
export async function applyTransformById(
  context: DirectTransformContext,
  editor: ActiveEditor,
  id: string
): Promise<void> {
  const transform = context.registry.get(id);
  if (transform === undefined) {
    // Only reachable from a stale keybinding or a manifest/registry mismatch.
    context.logger.error('Unknown transform id', new Error(id));
    return;
  }
  await applyTransform(context, editor, transform);
}

/** Re-applies whatever ran last. */
export async function transformAgain(
  context: TransformContext,
  editor: ActiveEditor
): Promise<void> {
  const id = context.lastTransform.get();
  const transform = id === undefined ? undefined : context.registry.get(id);
  if (transform === undefined) {
    context.notify.error(context.l10n.t('Nothing to apply again — run a transform first.'), { wait: false });
    return;
  }
  await applyTransform(context, editor, transform);
}

/** What a transform made of a text. */
interface StepResult {
  output: string;
  /** The line break after the value that was read, which belongs after the output. */
  lineBreak: string;
}

/**
 * Applies one transform to a text.
 *
 * The parts are kept apart for a transform that follows. In "minify, then encode
 * as Base64" the line break at the end of a file is not to be encoded.
 */
export function applyStep(
  transform: TransformDescriptor,
  input: string,
  scope?: SettingsScope
): StepResult {
  const lineBreak =
    transform.readsOneValue === true ? (/\r?\n$/.exec(input)?.[0] ?? '') : '';
  return {
    output: transform.apply(input.slice(0, input.length - lineBreak.length), scope),
    lineBreak,
  };
}

/**
 * Ensures there is something to transform, expanding an empty selection the
 * way the transform's own shape implies.
 *
 * @returns How to put the cursor back if nothing is changed after all, or
 *   undefined when there is genuinely nothing to act on. A whole document that
 *   stays selected after an error is replaced by the next key.
 */
export function ensureSelection(
  editor: ActiveEditor,
  kind: TransformKind
): (() => void) | undefined {
  // `TextRange` is plain data, so "is this selection empty?" is spelled out
  // rather than asked of a vscode.Selection.
  const isEmpty = (range: (typeof editor.selections)[number]): boolean =>
    range.start.line === range.end.line && range.start.character === range.end.character;
  if (editor.selections.some((selection) => !isEmpty(selection))) {
    return () => undefined;
  }
  const cursor = editor.selections[0]?.start ?? { line: 0, character: 0 };
  const restore = (): void => editor.moveCursor(cursor);

  // Line and JSON operations are document-shaped: with nothing selected, the
  // whole document is what the user means.
  if (kind === 'lines' || kind === 'json') {
    const text = editor.text();
    if (text.length === 0) {
      return undefined;
    }
    editor.select(editor.rangeOfOffsets(0, text.length));
    return restore;
  }

  // Case and codec operations are word-shaped: the word under the cursor is
  // what "camelCase this" means with nothing selected, falling back to the
  // line when the cursor sits on punctuation.
  if (editor.selectWord()) {
    return restore;
  }
  if (editor.currentLine().trim().length === 0) {
    return undefined;
  }
  editor.selectLine(cursor.line);
  return restore;
}

/** Applies `transform` to every selection and records the result. */
async function applyTransform(
  context: DirectTransformContext,
  editor: ActiveEditor,
  transform: TransformDescriptor
): Promise<void> {
  const restoreCursor = ensureSelection(editor, transform.kind);
  if (restoreCursor === undefined) {
    context.notify.error(context.l10n.t('Select some text first.'), { wait: false });
    return;
  }

  const inputs = editor.selectedTexts();

  let outputs: string[];
  try {
    const scope = documentScope(editor);
    outputs = inputs.map((input) => {
      const { output, lineBreak } = applyStep(transform, input, scope);
      return output + lineBreak;
    });
  } catch (error) {
    restoreCursor();
    // The lib layer's messages are written for this moment ("Input decodes to
    // bytes that are not valid UTF-8 text"), so they are shown verbatim. The
    // JSON parser's repeats part of the input, which must not become a link.
    const detail = error instanceof Error ? error.message : String(error);
    context.notify.error(
      plainText(context.l10n.t('{0} failed: {1}', context.l10n.t(transform.label), detail)),
      { wait: false }
    );
    context.logger.debug('transform rejected its input', { id: transform.id, detail });
    return;
  }

  const { result: applied, duration } = await withTiming(
    `transform:${transform.id}`,
    () => editor.transformSelections((original, index) => outputs[index] ?? original),
    { logger: context.logger }
  );

  if (!applied) {
    restoreCursor();
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  const counted = context.l10n.plural(outputs.length, {
    one: context.l10n.t('{count} selection'),
    other: context.l10n.t('{count} selections'),
  });
  context.status.flash(
    `$(check) ${context.l10n.t(transform.label)} · ${counted} · ${String(Math.round(duration))}ms`,
    2500
  );

  await context.lastTransform.set(transform.id);
  await context.history.add({
    id: transform.id,
    kind: transform.kind === 'json' ? 'json' : 'transform',
    timestamp: Date.now(),
    ...fileField(editor),
  });
}

/**
 * Records which file an operation ran against, when it ran against one.
 *
 * The basename is what History shows. The URI is what the file's timeline is
 * matched by, so it is recorded whole, scheme included.
 */
export function fileField(editor: ActiveEditor): { file?: string; uri?: string } {
  const location = editor.location();
  if (location === undefined) {
    return {};
  }
  const basename = location.fsPath.split(/[\\/]/).pop();
  return {
    ...(basename === undefined || basename.length === 0 ? {} : { file: basename }),
    uri: location.uri.toString(),
  };
}

/**
 * The read is retried because clipboard access is genuinely flaky: the
 * clipboard is a shared, lockable OS resource, and another process holding it
 * makes the read fail rather than wait. Three quick attempts turn that into a
 * non-event.
 */
async function readClipboard(
  context: TransformContext & { clipboard: ClipboardService }
): Promise<string | undefined> {
  try {
    return await retry(async () => context.clipboard.readText(), {
      maxAttempts: 3,
      delay: 50,
      backoff: 'linear',
      jitter: 'none',
      onRetry: (error, attempt) => {
        context.logger.debug('clipboard read failed; retrying', { attempt, error: String(error) });
      },
    });
  } catch (error) {
    if (error instanceof RetryExhaustedError) {
      context.logger.error('Clipboard read failed', error, { attempts: error.attempts });
      context.notify.error(
        context.l10n.t('Could not read the clipboard. Another application may be holding it.'),
        { wait: false }
      );
      return;
    }
    throw error;
  }
}

/** Transform the input only if another copy has not replaced it while the picker was open. */
export async function transformClipboard(
  context: TransformContext & { clipboard: ClipboardService }
): Promise<void> {
  const text = await readClipboard(context);
  if (text === undefined) {
    return;
  }
  if (text.length === 0) {
    context.notify.error(context.l10n.t('The clipboard is empty.'), { wait: false });
    return;
  }

  const picked = await context.ask.one(buildPickEntries(context.l10n, context.registry), {
    placeHolder: context.l10n.t('Transform the clipboard contents'),
  });
  if (picked === undefined) {
    return;
  }

  const transform = context.registry.get(picked.value);
  if (transform === undefined) {
    return;
  }

  let output: string;
  try {
    const result = applyStep(transform, text);
    output = result.output + result.lineBreak;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    context.notify.error(
      plainText(context.l10n.t('{0} failed: {1}', context.l10n.t(transform.label), detail)),
      { wait: false }
    );
    return;
  }

  const current = await readClipboard(context);
  if (current === undefined) {
    return;
  }
  if (current !== text) {
    context.notify.warn(context.l10n.t('The clipboard changed. Run the command again.'), { wait: false });
    return;
  }
  await context.clipboard.writeText(output);
  context.announce(
    `$(clippy) ${context.l10n.t('Clipboard transformed')} · ${context.l10n.t(transform.label)}`,
    2500
  );
  await context.lastTransform.set(transform.id);
}
