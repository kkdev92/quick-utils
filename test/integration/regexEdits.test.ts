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
