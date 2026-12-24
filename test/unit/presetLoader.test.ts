/**
 * What the preset loader is willing to read.
 *
 * The parsing lives in `presets.test.ts`; this is only about the decision to
 * open the file at all. That decision is a trust boundary: presets are the one
 * thing this extension reads without being asked to — a hosted service loads
 * them at activation and a watcher reloads them — so in a window the user has
 * told VS Code they do not trust, the file is content from a repository that
 * has not earned a read. The manifest says as much under
 * `capabilities.untrustedWorkspaces`, and that claim is only true because of
 * the check this suite pins.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFakeWorkspace } from '@kkdev92/vscode-ext-kit/testing';

const readFile = vi.fn();

vi.mock('vscode', () => ({
  workspace: {
    get isTrusted(): boolean {
      return state.trusted;
    },
    fs: { readFile },
  },
  Uri: {
    joinPath: (base: { path: string }, ...parts: string[]) => ({
      path: [base.path, ...parts].join('/'),
      toString: () => [base.path, ...parts].join('/'),
    }),
  },
}));

const state: { trusted: boolean } = { trusted: true };

const { loadPresets } = await import('../../src/features/presetLoader');
const { PresetStore } = await import('../../src/features/presets');
const logger = { debug: vi.fn(), warn: vi.fn() } as unknown as Parameters<typeof loadPresets>[2];
// The folder comes from the kit's fake, which stands in for the Workspace
// service; trust and the file read still go through the mocked `vscode`.
const workspace = createFakeWorkspace(['/repo']);

const encode = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));

describe('loadPresets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.trusted = true;
  });

  it('reads the file in a trusted workspace', async () => {
    readFile.mockResolvedValue(encode({ snippets: [{ name: 'header', body: '// (c)' }] }));
    const store = new PresetStore();

    await loadPresets(store, workspace, logger);

    expect(readFile).toHaveBeenCalledTimes(1);
    expect(store.presets.map((preset) => preset.name)).toEqual(['header']);
  });

  it('does not read the file at all in an untrusted workspace', async () => {
    state.trusted = false;
    readFile.mockResolvedValue(encode({ snippets: [{ name: 'header', body: '// (c)' }] }));
    const store = new PresetStore();

    await loadPresets(store, workspace, logger);

    // Not "read it and discard it" — the read never happens. A file the user
    // has not trusted is not parsed, not held, and not reported on.
    expect(readFile).not.toHaveBeenCalled();
    expect(store.presets).toEqual([]);
    expect(store.issues).toEqual([]);
    expect(store.loadedFrom).toBeUndefined();
  });

  it('drops presets already in effect when trust is revoked', async () => {
    readFile.mockResolvedValue(encode({ snippets: [{ name: 'header', body: '// (c)' }] }));
    const store = new PresetStore();
    await loadPresets(store, workspace, logger);
    expect(store.presets).toHaveLength(1);

    state.trusted = false;
    await loadPresets(store, workspace, logger);

    expect(store.presets).toEqual([]);
  });

  // The Agents window goes from the folder of one session to that of another
  // while the extension runs, and the reads can end in either order.
  it.each([
    ['finds a file', () => encode({ snippets: [{ name: 'first', body: '1' }] })],
    ['finds none', () => Promise.reject(new Error('no such file'))],
  ])('keeps the snippets of the folder that is open when a slower read %s', async (_name, answer) => {
    const folders = createFakeWorkspace(['/first']);
    let end!: () => void;
    const slow = new Promise<void>((resolve) => { end = resolve; });
    readFile.mockImplementation((uri: { path: string }) =>
      uri.path.startsWith('/first')
        ? slow.then(answer)
        : Promise.resolve(encode({ snippets: [{ name: 'second', body: '2' }] }))
    );
    const store = new PresetStore();

    const first = loadPresets(store, folders, logger);
    folders._setFolders(['/second']);
    await loadPresets(store, folders, logger);
    end();
    await first;

    expect(store.presets.map((preset) => preset.name)).toEqual(['second']);
  });
});
