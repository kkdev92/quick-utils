import type { TypedStorage } from '@kkdev92/vscode-ext-kit';
import { MutationQueue } from './mutationQueue';

export const MAX_RECIPE_NAME = 80;
export const MAX_RECIPE_STEPS = 24;

export interface RecipeStep {
  id: string;
  enabled: boolean;
}

export interface Recipe {
  name: string;
  steps: RecipeStep[];
}

export type StepAction = 'up' | 'down' | 'toggle' | 'remove' | 'duplicate';

/** Work on a draft. Repeated occurrences of the same transform are independent. */
export function changeStep(steps: RecipeStep[], index: number, action: StepAction): RecipeStep[] {
  const step = steps[index];
  if (step === undefined) {
    return steps;
  }
  const draft = steps.slice();
  switch (action) {
    case 'toggle':
      draft[index] = { ...step, enabled: !step.enabled };
      break;
    case 'remove':
      draft.splice(index, 1);
      break;
    case 'duplicate':
      if (steps.length < MAX_RECIPE_STEPS) {
        draft.splice(index + 1, 0, { ...step });
      }
      break;
    case 'up':
    case 'down': {
      const target = action === 'up' ? index - 1 : index + 1;
      if (target >= 0 && target < draft.length) {
        draft.splice(index, 1);
        draft.splice(target, 0, step);
      }
      break;
    }
  }
  return draft;
}

function valid(recipe: Recipe): boolean {
  return recipe.name.trim().length > 0 && recipe.name.length <= MAX_RECIPE_NAME &&
    recipe.steps.length > 0 && recipe.steps.length <= MAX_RECIPE_STEPS;
}

/** Merge independent saves, but refuse to overwrite another editor's changes. */
export class RecipeBook {
  private readonly writes = new MutationQueue();

  constructor(private readonly storage: TypedStorage<Recipe[]>) {}

  list(): Recipe[] | undefined {
    const result = this.storage.tryGet();
    if (!result.ok || !result.value.every(valid)) {
      return undefined;
    }
    const names = new Set(result.value.map(({ name }) => name));
    return names.size === result.value.length ? result.value : undefined;
  }

  /** Undefined before creates a recipe. Undefined after deletes one. */
  change(before: Recipe | undefined, after: Recipe | undefined): Promise<boolean> {
    return this.writes.run(async () => {
      const all = this.list();
      const name = before?.name ?? after?.name;
      if (!all || name === undefined || (after && !valid(after))) {
        return false;
      }
      const index = all.findIndex((recipe) => recipe.name === name);
      const current = all[index];
      if (before === undefined) {
        if (current || !after) {
          return false;
        }
      } else if (!current || current.steps.length !== before.steps.length ||
          current.steps.some((step, i) => step.id !== before.steps[i]?.id ||
            step.enabled !== before.steps[i]?.enabled)) {
        return false;
      }
      if (after && all.some((recipe, i) => i !== index && recipe.name === after.name)) {
        return false;
      }
      const updated = all.slice();
      if (after === undefined) {
        updated.splice(index, 1);
      } else if (index < 0) {
        updated.push(after);
      } else {
        updated[index] = after;
      }
      await this.storage.set(updated);
      return true;
    });
  }
}
