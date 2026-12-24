/**
 * Manifest consistency.
 *
 * `package.json` and `src/core/constants.ts` describe the same set of commands,
 * settings and views, and nothing at build time notices when they drift: a
 * command missing from the manifest is simply invisible in the palette, and a
 * setting missing from `contributes.configuration` silently reads its default
 * forever. These assertions are the thing that notices.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { assertManifestMatches } from '@kkdev92/vscode-ext-kit/testing';

import * as Contracts from '../../src/core/commands';
import { Settings } from '../../src/core/config';
import {
  COMMANDS,
  EXTENSION_ID,
  HAS_HISTORY,
  MARKETPLACE_ID,
  REGEX_TESTER_VIEW_TYPE,
  TIMELINE,
  VIEWS,
} from '../../src/core/constants';

interface Manifest {
  name: string;
  publisher: string;
  activationEvents: string[];
  capabilities: Record<string, unknown>;
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    configuration: { properties: Record<string, unknown> };
    views: Record<string, { id: string; type?: string }[]>;
    menus: Record<string, { command?: string; submenu?: string; when?: string; group?: string }[]>;
  };
}

const manifest = JSON.parse(
  readFileSync(join(__dirname, '../../package.json'), 'utf8')
) as Manifest;

const nlsEnglish = JSON.parse(
  readFileSync(join(__dirname, '../../package.nls.json'), 'utf8')
) as Record<string, string>;

const declaredCommands = new Set(manifest.contributes.commands.map((entry) => entry.command));

// VS Code finds no extension under another identifier, and the state report has no version.
it('identifies the extension as the manifest does', () => {
  expect(MARKETPLACE_ID).toBe(`${manifest.publisher}.${manifest.name}`);
});

it('shows the Clear History toolbar action only for nonempty History', () => {
  const clear = manifest.contributes.menus['view/title']?.find(
    ({ command }) => command === COMMANDS.HISTORY_CLEAR
  );
  expect(clear?.when).toBe(`view == ${VIEWS.HISTORY} && ${HAS_HISTORY}`);
});

// VS Code does not start an extension that has code in its Agents window otherwise.
it('declares that it runs in the Agents window', () => {
  expect(manifest.capabilities.agentsWindow).toEqual({ supported: true });
});

/**
 * Everything `src` is the authority for, in one call.
 *
 * `EditorSettings` is deliberately not listed: it reads VS Code's own `editor.*`
 * section, which this extension does not contribute and must not be told to.
 */
describe('what src declares', () => {
  it('is what package.json contributes', () => {
    assertManifestMatches(manifest, {
      engines: true,
      settings: [Settings],
      commands: Object.values(Contracts),
      views: Object.values(VIEWS),
      // No `allow`: every key this extension binds is its own command. A
      // keybinding naming one that does not exist is accepted by VS Code and
      // then does nothing when pressed, which is what this catches.
      keybindings: {},
    });
  });
});

describe('commands', () => {
  it('namespaces every command under the extension id', () => {
    for (const command of declaredCommands) {
      expect(command.startsWith(`${EXTENSION_ID}.`)).toBe(true);
    }
  });

  it('localises every command title through package.nls.json', () => {
    for (const entry of manifest.contributes.commands) {
      expect(entry.title).toMatch(/^%.+%$/);
      expect(nlsEnglish).toHaveProperty(entry.title.slice(1, -1));
    }
  });

  it('gives every command a palette category', () => {
    for (const entry of manifest.contributes.commands) {
      expect(entry.category).toBe('Quick Utils');
    }
  });
});

describe('settings', () => {
  it('localises every setting description', () => {
    for (const property of Object.values(manifest.contributes.configuration.properties)) {
      const description = (property as { description?: string }).description;
      expect(description).toMatch(/^%.+%$/);
      expect(nlsEnglish).toHaveProperty((description ?? '').slice(1, -1));
    }
  });
});

describe('views', () => {
  it('declares every view under the extension’s container', () => {
    const ids = (manifest.contributes.views[EXTENSION_ID] ?? []).map((view) => view.id);
    expect(ids).toEqual([VIEWS.TOOLS, VIEWS.HISTORY, VIEWS.SCRATCHPAD]);
  });

  it('declares the scratchpad as a webview, which is what lets it host a page', () => {
    const scratchpad = (manifest.contributes.views[EXTENSION_ID] ?? []).find(
      (view) => view.id === VIEWS.SCRATCHPAD
    );
    expect(scratchpad?.type).toBe('webview');
  });
});

describe('activation', () => {
  it('declares the webview activation event, without which the panel cannot be restored', () => {
    expect(manifest.activationEvents).toContain(`onWebviewPanel:${REGEX_TESTER_VIEW_TYPE}`);
  });

  it('declares the Timeline view activation event, without which the source is missing until a command runs', () => {
    // A timeline source exists only while its extension is running, and nothing
    // else starts this one when a window opens with the Timeline view showing.
    expect(manifest.activationEvents).toContain('onView:timeline');
  });
});

describe('menus', () => {
  it('references only declared commands', () => {
    // Keybindings were checked here too until `assertManifestMatches` grew a
    // `keybindings` option. Menus it does not read, so this half stays.
    const referenced = Object.values(manifest.contributes.menus)
      .flat()
      .map((entry) => entry.command)
      .filter((command): command is string => command !== undefined);

    for (const command of referenced) {
      expect(declaredCommands).toContain(command);
    }
  });

  it('hides the tree-item commands from the palette, where they have no argument', () => {
    const hidden = new Set(
      (manifest.contributes.menus.commandPalette ?? [])
        .filter((entry) => entry.when === 'false')
        .map((entry) => entry.command)
    );
    expect(hidden).toContain(COMMANDS.HISTORY_COPY);
    expect(hidden).toContain(COMMANDS.HISTORY_REAPPLY);
    expect(hidden).toContain(COMMANDS.HISTORY_LOAD_MORE);
  });
});

/**
 * The buttons and menu items on a row of the Timeline view's Quick Utils source.
 *
 * The provider says what a row offers through its context value, and the
 * manifest's `when` clauses read it back with a regular expression. Neither
 * side sees the other, so the clauses are evaluated here against the very
 * values the provider builds from {@link TIMELINE}.
 */
describe("a timeline row's commands", () => {
  const entries = manifest.contributes.menus['timeline/item/context'] ?? [];
  const CLAUSE = /^timelineItem =~ \/(.+)\/ && !listMultiSelection$/u;

  /** The commands the manifest offers on a row with this context value. */
  function offered(contextValue: string): string[] {
    const commands = entries
      .filter((entry) => {
        const pattern = CLAUSE.exec(entry.when ?? '')?.[1];
        return pattern !== undefined && new RegExp(pattern, 'u').test(contextValue);
      })
      .map((entry) => String(entry.command));
    return [...new Set(commands)].sort();
  }

  it('reads the context value, and only for a single selected row', () => {
    // The handlers take one row. With several selected, VS Code still passes
    // the one that was clicked, which would act on one and look like all.
    expect(entries).not.toHaveLength(0);
    for (const entry of entries) {
      expect(entry.when).toMatch(CLAUSE);
    }
  });

  it('offers a row exactly what its context value says it can do', () => {
    const { ITEM, REAPPLY, OUTPUT } = TIMELINE;

    expect(offered(ITEM)).toEqual([]);
    expect(offered(`${ITEM}${REAPPLY}`)).toEqual([COMMANDS.HISTORY_REAPPLY]);
    expect(offered(`${ITEM}${OUTPUT}`)).toEqual([COMMANDS.HISTORY_COPY]);
    expect(offered(`${ITEM}${REAPPLY}${OUTPUT}`)).toEqual([
      COMMANDS.HISTORY_COPY,
      COMMANDS.HISTORY_REAPPLY,
    ]);
  });

  it("offers nothing on another source's rows", () => {
    // Every timeline source shares the one menu, so the clauses are anchored
    // on this extension's prefix rather than on the suffix alone.
    expect(offered(`commit${TIMELINE.REAPPLY}${TIMELINE.OUTPUT}`)).toEqual([]);
    expect(offered(`x${TIMELINE.ITEM}${TIMELINE.REAPPLY}`)).toEqual([]);
    expect(offered('')).toEqual([]);
  });

  it('puts each command on the row and in its context menu', () => {
    // VS Code draws the `inline` group as buttons on the row and everything
    // else in the menu. The buttons only appear on hover, so the menu is what
    // a keyboard reaches.
    for (const command of [COMMANDS.HISTORY_REAPPLY, COMMANDS.HISTORY_COPY]) {
      const groups = entries
        .filter((entry) => entry.command === command)
        .map((entry) => (entry.group ?? '').split('@')[0]);
      expect(groups).toHaveLength(2);
      expect(groups).toContain('inline');
      expect(groups.filter((group) => group !== 'inline')).toHaveLength(1);
    }
  });
});
