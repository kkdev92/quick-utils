import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createMockLogger, createTestHost } from '@kkdev92/vscode-ext-kit/testing';
import { COMMANDS } from '../../src/core/constants';
import { plan } from '../../src/extension';
import { RegexClient } from '../../src/regex/client';

const range = (start: number, end: number) => ({
  start: { line: 0, character: start },
  end: { line: 0, character: end },
});
const file = { uri: 'file:/sample.txt', text: 'A1B KEEP', selections: [range(0, 3)] };
const regex = plan.services.find(({ token }) => token.id === 'quickUtils.regexClient')!.token;

function gate() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  return { pending, release };
}

for (const mode of ['extract', 'replace'] as const) {
  const extract = mode === 'extract';
  describe(mode + ' across an asynchronous scan', () => {
    const changes = ['unchanged', 'selection', 'text', 'reopened', 'prompt'];
    if (!extract) changes.push('confirmation', 'secondary selection');

    it.each(changes)('checks the input before editing (%s)', async (change) => {
      const entered = gate();
      const resume = gate();
      const client = new RegexClient(join(__dirname, '../../dist/regex-worker.js'), createMockLogger(vi));
      const host = createTestHost({
        plan,
        configureServices(services) {
          services.replaceSingleton(regex, () => ({
            async run(...args: Parameters<RegexClient['run']>) {
              entered.release();
              await resume.pending;
              return client.run(...args);
            },
            dispose: () => client.dispose(),
          }));
        },
      });

      const type = async (index: number, value: string) => {
        await vi.waitFor(() => expect(host.quickInput.inputBoxes[index]).toBeDefined());
        const input = host.quickInput.inputBoxes[index]!;
        input._type(value);
        input._accept();
      };
      const insert = () => host.editors._edit([{ range: range(0, 0), text: 'NEW ' }]);
      try {
        await host.start();
        host.editors._open(file);
        const call = await host.commands.executeTextEditor(
          extract ? COMMANDS.EXTRACT_MATCHES : COMMANDS.REPLACE_MATCHES, host.editors.active!
        );
        if (change === 'prompt') {
          await vi.waitFor(() => expect(host.quickInput.inputBoxes[0]).toBeDefined());
          insert();
        }
        await type(0, '[0-9]');
        if (!extract) {
          await vi.waitFor(() => expect(host.quickInput.quickPicks[0]).toBeDefined());
          host.quickInput.quickPicks[0]!._accept([]);
          await type(1, 'X');
          host.notifications._respondWith(0);
        }
        if (change !== 'prompt') {
          await Promise.race([
            entered.pending,
            call.settled.then(() => { throw new Error('The command stopped before the scan.'); }),
          ]);
        }
        if (change === 'selection') host.editors._select([range(4, 8)]);
        if (change === 'secondary selection') host.editors._select([range(0, 3), range(4, 8)]);
        if (change === 'text') insert();
        if (change === 'reopened') {
          host.editors._close(file.uri);
          host.editors._open(file);
        }
        if (change === 'confirmation') {
          const show = host.notifications.show.bind(host.notifications);
          vi.spyOn(host.notifications, 'show').mockImplementationOnce((...args) => {
            const answer = show(...args);
            insert();
            return answer;
          });
        }
        resume.release();
        await call.settled;

        const edits = host.editors.workspaceEdits.flatMap((batch) => batch.edits);
        if (change === 'unchanged') {
          if (extract) expect(host.editors._text()).toBe('1 KEEP');
          else {
            expect(edits).toHaveLength(1);
            expect(edits[0]).toMatchObject({ range: range(1, 2), text: 'X' });
          }
        } else {
          const inserted = ['prompt', 'text', 'confirmation'].includes(change);
          expect(host.editors._text()).toBe(inserted ? 'NEW A1B KEEP' : file.text);
          expect(edits).toHaveLength(0);
          expect(host.notifications.shown.at(-1)?.message).toContain('document or selection changed');
        }
      } finally {
        resume.release();
        await host.stop();
      }
    });
  });
}

/** Runs a command to its end, and answers what it asks as a person would. */
async function answer(
  command: string,
  document: { text: string; uri?: string; selections?: ReturnType<typeof range>[] },
  [pattern, flags = '', replacement = '']: [pattern: string, flags?: string, replacement?: string]
) {
  const client = new RegexClient(join(__dirname, '../../dist/regex-worker.js'), createMockLogger(vi));
  const host = createTestHost({
    plan,
    configureServices(services) {
      services.replaceSingleton(regex, () => client);
    },
  });
  try {
    await host.start();
    host.editors._open({ uri: 'file:/sample.txt', ...document });
    host.notifications._respondWith(0);
    const call = await host.commands.executeTextEditor(command, host.editors.active!);
    const { inputBoxes, quickPicks } = host.quickInput;
    const type = async (index: number, value: string) => {
      await vi.waitFor(() => expect(inputBoxes[index]).toBeDefined());
      inputBoxes[index]!._type(value);
      inputBoxes[index]!._accept();
    };
    await type(0, pattern);
    if (command === COMMANDS.REPLACE_MATCHES) {
      await vi.waitFor(() => expect(quickPicks[0]).toBeDefined());
      const pick = quickPicks[0]!;
      pick._accept(pick.items.filter((item) => flags.includes(String(item.description))));
      await type(1, replacement);
    }
    await call.settled;
    const edits = host.editors.workspaceEdits.flatMap((batch) => batch.edits);
    return {
      edits: edits.map(({ range: at, text: inserted }) => ({ range: at, text: inserted })),
      files: edits.map(({ uri }) => String(uri)),
      text: host.editors._text(),
      messages: host.notifications.shown.map(({ message }) => message),
    };
  } finally {
    await host.stop();
  }
}

describe('the line breaks of Windows', () => {
  const text = 'one\ntwo\n\nthree\n';

  // The same edits, at the same lines and columns: a line break is one place.
  it.each([
    ['^', 'm', '> '],
    ['$', 'm', ';'],
    ['^.*$', 'm', '[$&]'],
    ['^\\n', 'm', ''],
    ['\\s+', '', ' '],
    ['[^o]+', '', '-'],
    ['two\\n\\nthree', '', 'x'],
  ])('changes nothing about what /%s/%s replaces', async (...answers) => {
    const unix = await answer(COMMANDS.REPLACE_MATCHES, { text }, answers);
    const windows = await answer(COMMANDS.REPLACE_MATCHES, { text: text.replaceAll('\n', '\r\n') }, answers);
    expect(unix.edits.length).toBeGreaterThan(0);
    expect(windows.edits).toEqual(unix.edits);
    expect(windows.messages).toEqual(unix.messages);
  });

  it('are what a pattern that spells them out finds', async () => {
    const { edits } = await answer(COMMANDS.REPLACE_MATCHES, { text: 'a\r\nb' }, ['\\r\\n', '', ' ']);
    expect(edits).toMatchObject([
      { range: { start: { line: 0, character: 1 }, end: { line: 1, character: 0 } }, text: ' ' },
    ]);
  });

  it('add no empty match to an extracted list', async () => {
    const all = (lines: string) => ({
      text: lines,
      selections: [{ start: { line: 0, character: 0 }, end: { line: 1, character: 3 } }],
    });
    const unix = await answer(COMMANDS.EXTRACT_MATCHES, all('one\ntwo'), ['.*']);
    const windows = await answer(COMMANDS.EXTRACT_MATCHES, all('one\r\ntwo'), ['.*']);
    expect(unix.text).toBe('one\n\ntwo\n');
    expect(windows.text).toBe(unix.text);
  });
});

describe('replacing inside a selection', () => {
  it('reaches a selection that comes after the first 500 matches of the document', async () => {
    const { edits, messages } = await answer(
      COMMANDS.REPLACE_MATCHES,
      { text: `${'a'.repeat(600)} aaa`, selections: [range(601, 604)] },
      ['a', '', 'b']
    );
    expect(edits).toMatchObject([601, 602, 603].map((at) => ({ range: range(at, at + 1), text: 'b' })));
    expect(messages).toEqual(['Replace 3 matches?']);
  });

  it('is not misled by a match that starts before it', async () => {
    const { edits } = await answer(
      COMMANDS.REPLACE_MATCHES,
      { text: 'say "a" or "b"', selections: [range(11, 14)] },
      ['".*"', '', 'x']
    );
    expect(edits).toMatchObject([{ range: range(11, 14), text: 'x' }]);
  });
});

it('replaces in a document that was never saved', async () => {
  const uri = 'untitled:Untitled-1';
  const { edits, files, messages } = await answer(
    COMMANDS.REPLACE_MATCHES,
    { uri, text: 'a b' },
    ['b', '', 'c']
  );
  expect(messages).toEqual(['Replace 1 match?']);
  expect(edits).toMatchObject([{ range: range(2, 3), text: 'c' }]);
  expect(files).toEqual([uri]);
});
