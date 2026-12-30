/** What a transform leaves in the document and in the selection. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PickItem } from '@kkdev92/vscode-ext-kit';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS, STORAGE } from '../../src/core/constants';
import { plan } from '../../src/extension';

const at = (line: number, character: number) => ({ line, character });
const cursor = (line: number, character: number) => ({
  start: at(line, character),
  end: at(line, character),
});

describe('a transform', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = createTestHost({ plan });
    await host.start();
  });
  afterEach(async () => {
    await host.stop();
  });

  async function run(command: string): Promise<void> {
    await (await host.commands.executeTextEditor(command, host.editors.active!)).settled;
  }

  /** Queues the rows to choose, one for each picker to come. */
  function choose(...values: unknown[]): void {
    for (const value of values) {
      host.quickInput._respondWith((row: PickItem<unknown>) => row.value === value);
    }
  }

  /** Runs a recipe that is there already, up to its preview. */
  async function runRecipe(...ids: string[]): Promise<void> {
    const recipe = { name: 'Example', steps: ids.map((id) => ({ id, enabled: true })) };
    await host.storage.workspace.update(STORAGE.RECIPES, { v: 1, value: [recipe] });
    host.quickInput._respondWith(recipe.name);
    choose('preview');
    await run(COMMANDS.TRANSFORM_RECIPES);
  }

  describe('of a file that ends with a line break', () => {
    it.each([
      [COMMANDS.JSON_FORMAT, '{"b":1,"a":2}\n', '{\n    "b": 1,\n    "a": 2\n}\n'],
      [COMMANDS.JSON_MINIFY, '{ "b": 1 }\r\n', '{"b":1}\r\n'],
      [COMMANDS.JSON_SORT_KEYS, '{"b":1,"a":2}\n', '{\n    "a": 2,\n    "b": 1\n}\n'],
      [COMMANDS.JSON_MINIFY, '{ "b": 1 }', '{"b":1}'],
      [COMMANDS.SORT_LINES, 'b\na\n', 'a\nb\n'],
    ])('keeps it there (%s)', async (command, text, expected) => {
      host.editors._open({ text });
      await run(command);
      expect(host.editors._text()).toBe(expected);
    });

    it('puts only the last one back', async () => {
      host.editors._open({ text: '{ "b": 1 }\n\n\n' });
      await run(COMMANDS.JSON_MINIFY);
      expect(host.editors._text()).toBe('{"b":1}\n');
    });

    it('leaves it out of what a recipe encodes after a JSON step', async () => {
      host.editors._open({ text: '{ "b": 1 }\n' });
      host.notifications._respondWith(0);
      await runRecipe('json.format', 'json.minify', 'codec.base64Encode');
      expect(host.editors._text()).toBe(`${Buffer.from('{"b":1}').toString('base64')}\n`);
      // The preview shows what the document gets, the line break with it.
      expect(host.notifications.shown.at(-1)?.detail?.split('\n').slice(-2)).toEqual([
        String.raw`2. Minify JSON: "{\"b\":1}\n"`,
        String.raw`3. Base64 Encode: "eyJiIjoxfQ==\n"`,
      ]);
    });
  });

  it('keeps the next line apart from a decoded one', async () => {
    host.editors._open({
      text: 'YWI=\nnext',
      selections: [{ start: at(0, 0), end: at(1, 0) }],
    });
    await run(COMMANDS.BASE64_DECODE);
    expect(host.editors._text()).toBe('ab\nnext');
  });

  it('encodes the line break that was selected', async () => {
    host.editors._open({ text: 'ab\nnext', selections: [{ start: at(0, 0), end: at(1, 0) }] });
    await run(COMMANDS.BASE64_ENCODE);
    expect(host.editors._text()).toBe(`${Buffer.from('ab\n').toString('base64')}next`);
  });

  it('reads a copied line with its line break from the clipboard', async () => {
    await host.clipboard.writeText('{ "b": 1 }\n');
    choose('json.minify');
    await host.commands.execute(COMMANDS.TRANSFORM_CLIPBOARD);
    expect(host.clipboard.writes.at(-1)).toBe('{"b":1}\n');
  });

  describe('that changes nothing', () => {
    it.each([
      ['a document that is not JSON', COMMANDS.JSON_FORMAT, 'not\n{json}', cursor(1, 2)],
      ['a word that is not Base64', COMMANDS.BASE64_DECODE, 'some nonsense here', cursor(0, 7)],
      ['a line that is not Base64', COMMANDS.BASE64_DECODE, 'first\n ((  )) ', cursor(1, 3)],
    ])('leaves the cursor where it was in %s', async (_name, command, text, before) => {
      host.editors._open({ text, selections: [before] });
      await run(command);
      expect(host.notifications.shown.at(-1)?.message).toContain('failed');
      expect(host.editors._text()).toBe(text);
      // A document that stays selected is replaced by the next key.
      expect(host.editors.active?.selections).toEqual([before]);
    });

    it('leaves the cursor where it was if the editor refuses the edit', async () => {
      host.editors._open({ text: '{"a":1}', selections: [cursor(0, 3)] });
      host.editors._refuseNextEdit();
      await run(COMMANDS.JSON_FORMAT);
      expect(host.notifications.shown.at(-1)?.message).toContain('rejected the edit');
      expect(host.editors.active?.selections).toEqual([cursor(0, 3)]);
    });

    it('leaves the cursor where it was if a recipe fails or is cancelled', async () => {
      host.editors._open({ text: 'plain text', selections: [cursor(0, 3)] });
      await runRecipe('json.format', 'case.upper');
      expect(host.notifications.shown.at(-1)?.message).toContain('Stage 1');
      expect(host.editors.active?.selections).toEqual([cursor(0, 3)]);

      host.notifications._respondWith(undefined);
      await runRecipe('lines.sortAscending');
      expect(host.notifications.shown.at(-1)?.message).toContain('Apply the recipe');
      expect(host.editors._text()).toBe('plain text');
      expect(host.editors.active?.selections).toEqual([cursor(0, 3)]);
    });

    it('keeps a selection that the user made', async () => {
      const selection = { start: at(0, 0), end: at(0, 3) };
      host.editors._open({ text: 'not JSON', selections: [selection] });
      await run(COMMANDS.JSON_FORMAT);
      expect(host.editors.active?.selections).toEqual([selection]);
    });
  });
});
