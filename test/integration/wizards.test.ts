/**
 * Going back a step in the commands that ask several questions.
 *
 * Whoever goes back to look at an answer finds it there, and so is everything
 * that was entered after it.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  createTestHost,
  type FakeInputBox,
  type FakeQuickPick,
  type TestHost,
} from '@kkdev92/vscode-ext-kit/testing';

import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';

let host: TestHost;

beforeEach(async () => {
  host = createTestHost({ plan });
  await host.start();
});

afterEach(async () => {
  await host.stop();
});

/** Runs a command on an editor that holds `text`. */
async function run(command: string, text = '') {
  host.editors._open({ text });
  return host.commands.executeTextEditor(command, host.editors.active!);
}

/** The nth list or input box, once the command has opened it. */
async function nth<T>(opened: readonly T[], count: number): Promise<T> {
  await vi.waitFor(() => expect(opened).toHaveLength(count));
  return opened[count - 1]!;
}
const list = (count: number) => nth(host.quickInput.quickPicks, count);
const box = (count: number) => nth(host.quickInput.inputBoxes, count);
const back = (from: FakeQuickPick | FakeInputBox) => from._triggerButton(host.quickInput.backButton);
const rows = (from: FakeQuickPick, label: string) => from.items.filter((row) => row.label === label);
const enter = (into: FakeInputBox, text: string) => {
  into._type(text);
  into._accept();
};

it('keeps the length and the character classes of a password', async () => {
  const call = await run(COMMANDS.GENERATE_PASSWORD);
  enter(await box(1), '12');
  const classes = await list(1);
  classes.selectedItems = rows(classes, 'Digits (0–9)');
  back(classes);

  const length = await box(2);
  expect(length.value).toBe('12');
  length._accept();
  const again = await list(2);
  expect(again.selectedItems).toEqual(rows(again, 'Digits (0–9)'));
  again._accept();
  await call.settled;
  expect(host.editors._text()).toMatch(/^\d{12}$/);
});

it('keeps the pattern that was typed for a date', async () => {
  const call = await run(COMMANDS.INSERT_DATE);
  const formats = await list(1);
  formats._accept(rows(formats, 'Custom pattern…'));
  const pattern = await box(1);
  pattern._type('[in] YYYY');
  back(pattern);

  const again = await list(2);
  expect(again.activeItems).toEqual(rows(again, 'Custom pattern…'));
  again._accept();
  const typed = await box(2);
  expect(typed.value).toBe('[in] YYYY');
  typed._accept();
  await call.settled;
  expect(host.editors._text()).toMatch(/^in \d{4}$/);
});

it('keeps the pattern, the flags and the replacement', async () => {
  const call = await run(COMMANDS.REPLACE_MATCHES, 'ab AB');
  enter(await box(1), 'ab');
  const flags = await list(1);
  flags._accept(rows(flags, 'Ignore case'));
  const replacement = await box(2);
  replacement._type('x');
  back(replacement);

  const flagsAgain = await list(2);
  expect(flagsAgain.selectedItems).toEqual(rows(flagsAgain, 'Ignore case'));
  back(flagsAgain);
  const pattern = await box(3);
  expect(pattern.value).toBe('ab');
  pattern._accept();
  (await list(3))._accept();
  const last = await box(4);
  expect(last.value).toBe('x');
  last._hide();
  await call.settled;
});
