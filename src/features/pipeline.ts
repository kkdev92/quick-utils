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
  withTiming,
  type ActiveEditor,
} from '@kkdev92/vscode-ext-kit';

import type { TransformDescriptor } from '../core/types';
import { documentScope } from '../core/config';
import { buildPickEntries, ensureSelection, fileField } from './transform';
import type { TransformContext } from './transform';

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
  const picked = await context.ask.many(buildPickEntries(context.l10n, context.registry), {
    placeHolder: context.l10n.t('Select transforms to run in sequence'),
    prompt: context.l10n.t('Applied top to bottom, in the order shown here.'),
  });
  if (picked === undefined || picked.length === 0) {
    return;
  }

  const stages = picked
    .filter((entry): entry is Extract<typeof entry, { value: string }> => 'value' in entry)
    .map((entry) => context.registry.get(entry.value))
    .filter((transform): transform is TransformDescriptor => transform !== undefined);

  if (stages.length === 0) {
    return;
  }

  // The scope is resolved once, from the first stage: a pipeline that silently
  // switched between "the word under the cursor" and "the whole document"
  // between stages would be impossible to predict.
  const first = stages[0] as TransformDescriptor;
  if (!ensureSelection(editor, first.kind)) {
    await context.notify.error(context.l10n.t('Select some text first.'));
    return;
  }

  const scope = documentScope(editor);
  let outputs = editor.selectedTexts();
  for (const [index, stage] of stages.entries()) {
    try {
      outputs = outputs.map((text) => stage.apply(text, scope));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await context.notify.error(
        context.l10n.t('Stage {0} ({1}) failed: {2}', String(index + 1), context.l10n.t(stage.label), detail)
      );
      context.logger.debug('pipeline stage rejected its input', { id: stage.id, stage: index });
      return;
    }
  }

  const { result: applied, duration } = await withTiming(
    'pipeline',
    () => editor.transformSelections((original, index) => outputs[index] ?? original),
    { logger: context.logger }
  );

  if (!applied) {
    await context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'));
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
