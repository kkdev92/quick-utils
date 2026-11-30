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
import { COMMANDS, EXTENSION_ID, HAS_HISTORY, REGEX_TESTER_VIEW_TYPE, VIEWS } from '../../src/core/constants';

interface Manifest {
  name: string;
  activationEvents: string[];
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    configuration: { properties: Record<string, unknown> };
    views: Record<string, { id: string; type?: string }[]>;
    menus: Record<string, { command?: string; submenu?: string; when?: string }[]>;
  };
}

const manifest = JSON.parse(
  readFileSync(join(__dirname, '../../package.json'), 'utf8')
) as Manifest;

const nlsEnglish = JSON.parse(
  readFileSync(join(__dirname, '../../package.nls.json'), 'utf8')
) as Record<string, string>;

const declaredCommands = new Set(manifest.contributes.commands.map((entry) => entry.command));

it('shows the Clear History toolbar action only for nonempty History', () => {
  const clear = manifest.contributes.menus['view/title']?.find(
    ({ command }) => command === COMMANDS.HISTORY_CLEAR
  );
  expect(clear?.when).toBe(`view == ${VIEWS.HISTORY} && ${HAS_HISTORY}`);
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
