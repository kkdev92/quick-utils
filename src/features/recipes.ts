import {
  toPickItem,
  type ActiveEditor,
  type LogChannelService,
  type PickItem,
} from '@kkdev92/vscode-ext-kit';

import {
  changeStep, MAX_RECIPE_NAME, MAX_RECIPE_STEPS,
  type Recipe, type RecipeBook, type RecipeStep, type StepAction,
} from '../core/recipes';
import type { TransformDescriptor } from '../core/types';
import { captureEditTarget, warnTargetChanged } from './editTarget';
import { applyPipeline } from './pipeline';
import { buildPickEntries, type TransformContext } from './transform';

type Context = TransformContext & { recipes: RecipeBook; logChannel: LogChannelService };
type Action = 'add' | 'preview' | 'save' | 'delete' | number;

function label(context: Context, step: RecipeStep): string {
  const transform = context.registry.get(step.id);
  return transform ? context.l10n.t(transform.label) : context.l10n.t('Unavailable: {0}', step.id);
}

async function editStep(context: Context, steps: RecipeStep[], index: number): Promise<RecipeStep[]> {
  const step = steps[index];
  if (!step) {
    return steps;
  }
  const { l10n } = context;
  const actions: PickItem<StepAction>[] = [
    toPickItem('toggle', { label: step.enabled ? l10n.t('Disable step') : l10n.t('Enable step') }),
  ];
  if (index > 0) {
    actions.push(toPickItem('up', { label: l10n.t('Move up'), icon: 'arrow-up' }));
  }
  if (index < steps.length - 1) {
    actions.push(toPickItem('down', { label: l10n.t('Move down'), icon: 'arrow-down' }));
  }
  if (steps.length < MAX_RECIPE_STEPS) {
    actions.push(toPickItem('duplicate', { label: l10n.t('Duplicate step'), icon: 'copy' }));
  }
  actions.push(toPickItem('remove', { label: l10n.t('Remove step'), icon: 'trash' }));
  const chosen = await context.ask.one(actions, { placeHolder: label(context, step) });
  return chosen ? changeStep(steps, index, chosen.value) : steps;
}

/** Says what failed, with a button that opens the log, where the reason is. */
async function offerLog({ l10n, notify, logChannel }: Context, message: string): Promise<void> {
  const answer = await notify.error(message, {
    actions: [{ title: l10n.t('Show Log'), value: 'log' as const }],
  });
  if (answer === 'log') {
    logChannel.show();
  }
}

async function persist(context: Context, before: Recipe | undefined, after: Recipe | undefined): Promise<void> {
  const { l10n, notify, recipes } = context;
  try {
    if (!await recipes.change(before, after)) {
      notify.warn(l10n.t('The recipe list changed. Reopen it and try again.'), { wait: false });
      return;
    }
  } catch (error) {
    context.logger.error('Recipe write failed', error);
    // The command ends here, whether or not the message is ever answered.
    void offerLog(context, l10n.t('Could not update the saved recipes.'));
    return;
  }
  context.status.flash(after ? l10n.t('Recipe saved') : l10n.t('Recipe deleted'), 2000);
}

/** A draft is local to this command. Only an explicit save persists it. */
export async function editRecipe(context: Context, editor: ActiveEditor, signal: AbortSignal): Promise<void> {
  const { l10n, ask, notify, recipes, registry } = context;
  const isCurrent = captureEditTarget(editor, 'all');
  const saved = recipes.list();
  if (!saved) {
    notify.error(l10n.t('The saved recipes could not be read. No recipes were changed.'), { wait: false });
    return;
  }
  const items = saved.map((recipe) => toPickItem<Recipe | undefined>(recipe, {
    label: recipe.name,
    detail: recipe.steps.filter((step) => step.enabled).map((step) => label(context, step)).join(' → '),
  }));
  items.push(toPickItem(undefined, { label: l10n.t('New recipe…'), icon: 'add' }));
  const choice = await ask.one(items, { placeHolder: l10n.t('Choose a workspace recipe or create one') });
  if (!choice) {
    return;
  }
  const original = choice.value;
  let steps = original?.steps ?? [];
  while (!signal.aborted) {
    const actions: PickItem<Action>[] = [];
    if (steps.some((step) => step.enabled)) {
      actions.push(toPickItem('preview', { label: l10n.t('Preview and apply…'), icon: 'play' }));
    }
    if (steps.length < MAX_RECIPE_STEPS) {
      actions.push(toPickItem('add', { label: l10n.t('Add step…'), icon: 'add' }));
    }
    if (steps.length > 0) {
      actions.push(toPickItem('save', { label: l10n.t('Save recipe…'), icon: 'save' }));
    }
    steps.forEach((step, index) => {
      actions.push(toPickItem(index, {
        label: l10n.t('{0}. {1}', String(index + 1), label(context, step)),
        description: step.enabled ? '' : l10n.t('Disabled'),
        icon: step.enabled ? 'check' : 'circle-slash',
      }));
    });
    if (original) {
      actions.push(toPickItem('delete', { label: l10n.t('Delete recipe…'), icon: 'trash' }));
    }
    const command = await ask.one(actions, {
      title: original?.name ?? l10n.t('New recipe'),
      placeHolder: l10n.t('Select a step to reorder, duplicate, disable or remove it'),
    });
    if (!command || signal.aborted) {
      return;
    }
    const action = command.value;
    if (typeof action === 'number') {
      steps = await editStep(context, steps, action);
    } else if (action === 'add') {
      const picked = await ask.one(buildPickEntries(l10n, registry), {
        placeHolder: l10n.t('Select a transform'),
      });
      if (picked && 'value' in picked) {
        steps = [...steps, { id: picked.value, enabled: true }];
      }
    } else if (action === 'save') {
      const name = await ask.text({
        prompt: l10n.t('Recipe name for this workspace'),
        value: original?.name ?? '',
        validate: (value) => {
          const trimmed = value.trim();
          if (trimmed.length === 0 || trimmed.length > MAX_RECIPE_NAME) {
            return l10n.t('Enter a name of 1 to {0} characters.', String(MAX_RECIPE_NAME));
          }
          return saved.some((entry) => entry !== original && entry.name === trimmed)
            ? l10n.t('A recipe with that name already exists.') : undefined;
        },
      });
      if (name !== undefined && !signal.aborted) {
        return persist(context, original, { name: name.trim(), steps });
      }
    } else if (action === 'delete' && original) {
      if (await notify.confirm(l10n.t('Delete recipe “{0}”?', original.name), {
        yesText: l10n.t('Delete'),
      }) && !signal.aborted) {
        return persist(context, original, undefined);
      }
    } else if (action === 'preview') {
      if (!isCurrent()) {
        return warnTargetChanged(context);
      }
      const stages: TransformDescriptor[] = [];
      for (const step of steps) {
        if (!step.enabled) {
          continue;
        }
        const stage = registry.get(step.id);
        if (!stage) {
          notify.error(l10n.t('Remove or disable the unavailable step “{0}”.', step.id), { wait: false });
          break;
        }
        stages.push(stage);
      }
      if (stages.length === steps.filter((step) => step.enabled).length) {
        return applyPipeline(context, editor, stages, { signal });
      }
    }
  }
}
