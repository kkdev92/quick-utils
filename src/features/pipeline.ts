/**
 * Applying several transforms in one go.
 *
 * "Trim trailing whitespace, then remove duplicates, then sort" is a thing
 * people do three commands at a time. This runs the chosen transforms in
 * order, and collapses the whole run into a single undo step.
 *
 * Each stage consumes the previous stage's output in memory. All selections
 * are replaced in one edit after every stage succeeds.
 */

import {
  plainText,
  withTiming,
  type ActiveEditor,
} from '@kkdev92/vscode-ext-kit';

import type { TransformDescriptor } from '../core/types';
import { documentScope } from '../core/config';
import { applyStep, buildPickEntries, ensureSelection, fileField } from './transform';
import type { TransformContext } from './transform';
import { captureEditTarget, warnTargetChanged } from './editTarget';

/**
 * Asks which transforms to run, then runs them in order.
 *
 * `pickMany` returns items in list order, not in the order they were ticked, so
 * the pipeline runs in the order shown in the picker. The prompt says so —
 * guessing at a click order the API does not report would be worse than being
 * explicit about the one it does.
 */
export async function runPipeline(
  context: TransformContext,
  editor: ActiveEditor
): Promise<void> {
  const isCurrent = captureEditTarget(editor, 'all');
  const picked = await context.ask.many(buildPickEntries(context.l10n, context.registry), {
    placeHolder: context.l10n.t('Select transforms to run in sequence'),
    prompt: context.l10n.t('Applied top to bottom, in the order shown here.'),
  });
  if (picked === undefined || picked.length === 0) {
    return;
  }
  if (!isCurrent()) {
    return warnTargetChanged(context);
  }

  const stages = picked
    .map((entry) => context.registry.get(entry.value))
    .filter((transform): transform is TransformDescriptor => transform !== undefined);

  if (stages.length === 0) {
    return;
  }

  await applyPipeline(context, editor, stages);
}

// A repeated encoding can grow exponentially even within the step limit.
const MAX_RECIPE_UNITS = 4 * 1024 * 1024;

/** Show control characters and keep previews small even for large selections. */
function sample(text: string): string {
  const value = JSON.stringify(text.slice(0, 100));
  return text.length > 100 ? value + '…' : value;
}

/** Compute once. A recipe commits exactly the outputs the user reviewed. */
export async function applyPipeline(
  context: TransformContext,
  editor: ActiveEditor,
  stages: TransformDescriptor[],
  preview?: { signal: AbortSignal }
): Promise<void> {
  // The scope is resolved once, from the first stage: a pipeline that silently
  // switched between "the word under the cursor" and "the whole document"
  // between stages would be impossible to predict.
  const first = stages[0];
  const restoreCursor = first && ensureSelection(editor, first.kind);
  if (restoreCursor === undefined) {
    context.notify.error(context.l10n.t('Select some text first.'), { wait: false });
    return;
  }

  const scope = documentScope(editor);
  const isCurrent = captureEditTarget(editor, 'all');
  let outputs = editor.selectedTexts();
  // What the steps left out at the end of each text, to be put back there.
  const lineBreaks = outputs.map(() => '');
  const sizeWarning = (): void => {
    restoreCursor();
    context.notify.warn(
      context.l10n.t('Recipe size limit exceeded. Select less text or disable a step.'),
      { wait: false }
    );
  };
  if (preview && outputs.reduce((total, text) => total + text.length, 0) > MAX_RECIPE_UNITS) {
    sizeWarning();
    return;
  }
  const samples = preview ? [context.l10n.t('Before: {0}', sample(outputs[0] ?? ''))] : [];
  for (const [index, stage] of stages.entries()) {
    try {
      const next: string[] = [];
      let total = 0;
      for (const [position, text] of outputs.entries()) {
        const { output, lineBreak } = applyStep(stage, text, scope);
        total += output.length;
        if (preview && total > MAX_RECIPE_UNITS) {
          sizeWarning();
          return;
        }
        next.push(output);
        lineBreaks[position] += lineBreak;
      }
      outputs = next;
      if (preview) {
        samples.push(context.l10n.t('{0}. {1}: {2}', String(index + 1),
          context.l10n.t(stage.label), sample((outputs[0] ?? '') + (lineBreaks[0] ?? ''))));
      }
    } catch (error) {
      restoreCursor();
      const detail = error instanceof Error ? error.message : String(error);
      context.notify.error(
        plainText(
          context.l10n.t('Stage {0} ({1}) failed: {2}', String(index + 1), context.l10n.t(stage.label), detail)
        ),
        { wait: false }
      );
      context.logger.debug('pipeline stage rejected its input', { id: stage.id, stage: index });
      return;
    }
  }

  outputs = outputs.map((output, position) => output + (lineBreaks[position] ?? ''));

  if (preview) {
    if (preview.signal.aborted) {
      restoreCursor();
      return;
    }
    const answer = await context.notify.info(
      context.l10n.plural(outputs.length, {
        one: context.l10n.t('Apply the recipe to one selection?'),
        other: context.l10n.t('Apply the recipe to {count} selections?'),
      }),
      {
        modal: true,
        detail: [context.l10n.t('Preview of the first selection, up to 100 characters per step.'),
          ...samples].join('\n'),
        actions: [{ title: context.l10n.t('Apply'), value: 'apply' as const }],
      }
    );
    if (answer !== 'apply' || preview.signal.aborted) {
      // Not if the user has moved on to something else in the meantime.
      if (isCurrent()) {
        restoreCursor();
      }
      return;
    }
  }
  if (!isCurrent()) {
    return warnTargetChanged(context);
  }
  const { result: applied, duration } = await withTiming(
    'pipeline',
    () => editor.transformSelections((original, index) => outputs[index] ?? original),
    { logger: context.logger }
  );

  if (!applied) {
    restoreCursor();
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  context.status.flash(
    `$(check) ${context.l10n.plural(stages.length, {
      one: context.l10n.t('{count} transform'),
      other: context.l10n.t('{count} transforms'),
    })} · ${String(Math.round(duration))}ms`,
    2500
  );

  const last = stages[stages.length - 1] as TransformDescriptor;
  await context.lastTransform.set(last.id);
  await context.history.add({
    id: last.id,
    kind: last.kind === 'json' ? 'json' : 'transform',
    timestamp: Date.now(),
    ...fileField(editor),
  });
}
