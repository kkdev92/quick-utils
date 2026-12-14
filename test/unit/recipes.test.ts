import { describe, expect, it, vi } from 'vitest';
import { defineExtension, defineModule } from '@kkdev92/vscode-ext-kit';
import { createMockExtensionContext } from '@kkdev92/vscode-ext-kit/testing';
import { RecipeBook, changeStep, MAX_RECIPE_STEPS, type Recipe } from '../../src/core/recipes';
import { RecipesStorage } from '../../src/core/storage';

const original: Recipe = {
  name: 'Two steps',
  steps: [{ id: 'case.lower', enabled: true }, { id: 'case.upper', enabled: true }],
};

async function open() {
  const context = createMockExtensionContext(vi);
  const app = defineExtension({
    name: 'Recipes',
    modules: [defineModule('recipes', (module) => {
      module.storage.add(RecipesStorage);
    })],
    exports: {
      inject: { storage: RecipesStorage.token },
      create: ({ storage }) => new RecipeBook(storage),
    },
  });
  return { book: await app.activate(context), context, close: app.deactivate };
}

describe('recipe drafts', () => {
  it('edits repeated stages by position and keeps the original untouched', () => {
    const copy = changeStep(original.steps, 0, 'duplicate');
    const toggled = changeStep(copy, 1, 'toggle');
    const reordered = changeStep(toggled, 1, 'down');
    expect(reordered.map(({ id }) => id)).toEqual(['case.lower', 'case.upper', 'case.lower']);
    expect(reordered.map(({ enabled }) => enabled)).toEqual([true, true, false]);
    expect(changeStep(reordered, 2, 'up')).toEqual(toggled);
    expect(changeStep(toggled, 1, 'remove')).toEqual(original.steps);
    expect(original.steps).toHaveLength(2);
  });

  it('limits the number of stages and never wraps an edge move', () => {
    const full = Array.from({ length: MAX_RECIPE_STEPS }, () => original.steps[0]!);
    expect(changeStep(full, 0, 'duplicate')).toHaveLength(MAX_RECIPE_STEPS);
    expect(changeStep(original.steps, 0, 'up')).toEqual(original.steps);
    expect(changeStep(original.steps, 1, 'down')).toEqual(original.steps);
  });
});

describe('workspace recipe storage', () => {
  it('serializes independent creates and rejects a stale update or deletion', async () => {
    const { book, close } = await open();
    try {
      const other = { ...original, name: 'Other' };
      expect(await Promise.all([
        book.change(undefined, original), book.change(undefined, other),
        book.change(undefined, original),
      ])).toEqual([true, true, false]);
      expect(book.list()).toEqual([original, other]);
      const current = { ...original, steps: changeStep(original.steps, 1, 'toggle') };
      expect(await book.change(original, current)).toBe(true);
      expect(await book.change(original, other)).toBe(false);
      expect(await book.change(original, undefined)).toBe(false);
      expect(await book.change(current, other)).toBe(false);
      expect(await book.change(current, undefined)).toBe(true);
      expect(book.list()).toEqual([other]);
    } finally {
      await close();
    }
  });

  it.each([['malformed'], [original, original], [{ ...original, steps: [] }]].map((entries) => ({ entries })))(
    'leaves an invalid workspace list intact ($entries)',
    async ({ entries }) => {
      const { book, context, close } = await open();
      try {
        const stored = { v: 1, value: entries };
        await context.workspaceState.update(RecipesStorage.key, stored);
        expect(book.list()).toBeUndefined();
        expect(await book.change(undefined, original)).toBe(false);
        expect(context.workspaceState.get(RecipesStorage.key)).toEqual(stored);
      } finally {
        await close();
      }
    }
  );
});
