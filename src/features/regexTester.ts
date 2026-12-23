/**
 * The Regex Tester panel.
 *
 * The webview owns the UI and nothing else: it has no access to the file
 * system, and it does not run the pattern. Every match request crosses the RPC
 * channel to the host, which runs it in the regex worker under a timeout — so
 * a pattern typed into the tester can neither read the workspace nor hang the
 * editor.
 */

import * as vscode from 'vscode';
import {
  generateCSP,
  generateNonce,
  plainText,
  s,
  validateSchema,
  type ActiveEditor,
  type ManagedFileWatcher,
  type ManagedWebviewPanel,
} from '@kkdev92/vscode-ext-kit';

import { CONFIG, EXTENSION_ID, REGEX_MATCH_LIMIT, REGEX_TESTER_VIEW_TYPE } from '../core/constants';
import type { TesterServices } from '../core/services';
import { RegexError } from '../lib/regex';
import { RegexTimeoutError } from '../regex/client';
import { validateWorkspaceGlob } from './workspaceGlob';
// The RPC contract lives in a vscode-free module so the page script bundle is
// typed against the exact same interfaces — see src/webview/protocol.ts.
import type { RegexTesterSchema, Subject } from '../webview/protocol';

/** Formats the match count, noting when the collection was cut short. */
function summarise(context: TesterServices, count: number, truncated: boolean): string {
  const counted = context.l10n.plural(count, {
    zero: context.l10n.t('No matches'),
    one: context.l10n.t('{count} match'),
    other: context.l10n.t('{count} matches'),
  });
  return truncated
    ? `${counted} · ${context.l10n.t('stopped at the first {0}', String(REGEX_MATCH_LIMIT))}`
    : counted;
}

/**
 * Schema for the one request whose parameters cross a trust boundary.
 *
 * The webview runs page script, so its messages are input rather than
 * arguments: a malformed `test` payload should be rejected here, not passed
 * into the worker.
 */
const testParamsSchema = s.object({
  pattern: s.string({ maxLength: 4096 }),
  flags: s.string({ maxLength: 8, pattern: /^[gimsuyvd]*$/ }),
  input: s.string(),
});

type TesterPanel = ManagedWebviewPanel<RegexTesterSchema>;

interface EditorSubject {
  readonly subject: Subject;
  readonly uri: vscode.Uri | undefined;
  readonly offset: number;
}

/** At most one tester panel exists; a second invocation reveals the first. */
let current: { panel: TesterPanel; useSelection(selection: EditorSubject): void } | undefined;

function editorSubject(
  context: TesterServices,
  editor: ActiveEditor,
  selection: string
): EditorSubject {
  const location = editor.location();
  const start = editor.selections[0]?.start;
  return {
    subject: {
      name: location?.uri.path.split('/').pop() ?? context.l10n.t('editor'),
      text: selection || editor.text(),
    },
    uri: location === undefined ? undefined : vscode.Uri.parse(location.uri.toString()),
    offset: selection.length > 0 && start !== undefined ? (editor.offsetsAt([start])[0] ?? 0) : 0,
  };
}

/** Captures the selection before revealing the tester changes focus. */
export async function testSelection(context: TesterServices, editor: ActiveEditor): Promise<void> {
  const selection = editor.selectedText();
  if (selection.length === 0) {
    context.notify.info(context.l10n.t('Select some text first.'), { wait: false });
    return;
  }
  await openRegexTester(context, editorSubject(context, editor, selection));
}

/** Opens the tester, or reveals it if already open. */
export async function openRegexTester(
  context: TesterServices,
  selection?: EditorSubject
): Promise<void> {
  if (current !== undefined) {
    current.panel.reveal(vscode.ViewColumn.Beside);
    if (selection !== undefined) {
      current.useSelection(selection);
    }
    return;
  }

  const panel = context.webviews.openPanel<RegexTesterSchema>({
    viewType: REGEX_TESTER_VIEW_TYPE,
    title: context.l10n.t('Regex Tester'),
    column: vscode.ViewColumn.Beside,
    enableScripts: true,
  });

  try {
    await initialiseRegexTester(context, panel, selection);
  } catch (error) {
    panel.dispose();
    throw error;
  }
}

/**
 * Wires up a fresh (or restored) panel: HTML, RPC handlers, teardown.
 *
 * Exported because the restore path comes from `module.webviews.restorePanel`
 * rather than from here — the webview restores its own pattern and subject via
 * `setState`/`getState`, so a restored panel needs nothing replayed, only the
 * same wiring.
 */
export async function initialiseRegexTester(
  context: TesterServices,
  panel: TesterPanel,
  selection?: EditorSubject
): Promise<void> {
  current?.panel.dispose();

  /** The document a subject was taken from, so matches can be revealed in it. */
  let boundDocument: vscode.Uri | undefined;
  let boundOffset = 0;

  let subjectWatcher: ManagedFileWatcher | undefined;
  let sourceRequest = 0;
  let ready = false;
  let pending: Subject | undefined;
  let sending: AbortController | undefined;

  // Keep a selection until the page acknowledges it. Hiding a panel can
  // destroy its page while the host and its current source stay alive.
  async function deliverSelection(): Promise<void> {
    if (!ready || pending === undefined || sending !== undefined) {
      return;
    }
    const controller = new AbortController();
    sending = controller;
    try {
      await panel.rpc.request('setSubject', pending, {
        signal: controller.signal,
        timeoutMs: 5000,
      });
      if (!controller.signal.aborted) {
        pending = undefined;
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        context.logger.warn('Could not deliver the regex selection', { error: String(error) });
        context.notify.warn(
          context.l10n.t('The Regex Tester could not load the selection. Try again.'),
          { wait: false }
        );
      }
    } finally {
      if (sending === controller) {
        sending = undefined;
      }
    }
  }

  function setSource(uri?: vscode.Uri, watcher?: ManagedFileWatcher, offset = 0): void {
    sending?.abort();
    sending = undefined;
    pending = undefined;
    subjectWatcher?.dispose();
    subjectWatcher = watcher;
    boundDocument = uri;
    boundOffset = offset;
  }

  function useSelection(selected: EditorSubject): void {
    ++sourceRequest;
    setSource(selected.uri, undefined, selected.offset);
    pending = selected.subject;
    void deliverSelection();
  }

  current = { panel, useSelection };
  if (selection !== undefined) {
    useSelection(selection);
  }

  panel.onDidChangeVisibility((visible) => {
    if (!visible) {
      ready = false;
      sending?.abort();
      sending = undefined;
    }
  });
  panel.rpc.onEvent('ready', () => {
    ready = true;
    void deliverSelection();
  });

  function follow(
    watcher: ManagedFileWatcher,
    read: () => Promise<Subject | undefined>,
    uri?: vscode.Uri
  ): void {
    setSource(uri, watcher);
    let revision = 0;
    watcher.onDidChange((events) => {
      if (uri !== undefined && !events.some((event) => event.uri.toString() === uri.toString())) {
        return;
      }
      const requested = ++revision;
      void read()
        .then((subject) => {
          if (subject !== undefined && subjectWatcher === watcher && requested === revision) {
            panel.rpc.emit('subject', subject);
          }
        })
        .catch((error: unknown) => {
          context.logger.debug('Could not re-read the regex subject', { error: String(error) });
        });
    });
  }

  panel.onDidDispose(() => {
    ++sourceRequest;
    setSource();
    if (current?.panel === panel) {
      current = undefined;
    }
  });

  panel.rpc.onRequest('test', async (params) => {
    const validated = validateSchema(testParamsSchema, params);
    if (!('value' in validated)) {
      context.logger.warn('Rejected a malformed test request from the webview', {
        issues: validated.issues.map((issue) => issue.message),
      });
      return {
        matches: [],
        truncated: false,
        summary: '',
        error: context.l10n.t('Invalid request.'),
      };
    }

    const { pattern, flags, input } = validated.value;
    if (pattern.length === 0) {
      return { matches: [], truncated: false, summary: '' };
    }

    const timeoutMs = context.config.read().get(CONFIG.REGEX_TIMEOUT);
    try {
      // An operation of its own: the scan needs a signal that dies with the
      // extension, and an RPC handler is not a command so nothing hands it one.
      const { matches, truncated } = await context.operations.run('regexTester.test', (operation) =>
        context.client.run(
          { pattern, flags, input, limit: REGEX_MATCH_LIMIT },
          timeoutMs,
          operation.signal
        )
      );
      return { matches, truncated, summary: summarise(context, matches.length, truncated) };
    } catch (error) {
      if (error instanceof RegexTimeoutError) {
        void warnAboutTimeout(context, timeoutMs);
        return { matches: [], truncated: false, summary: '', error: error.message };
      }
      if (error instanceof RegexError) {
        return { matches: [], truncated: false, summary: '', error: error.message };
      }
      context.logger.error('The regex tester could not run a pattern', error);
      return {
        matches: [],
        truncated: false,
        summary: '',
        error: context.l10n.t('The pattern could not be run.'),
      };
    }
  });

  panel.rpc.onRequest('loadFromEditor', () => {
    ++sourceRequest;
    // The tester itself is not a text editor, so the active editor already
    // points at the document beside it.
    const source = context.editors.active;
    if (source === undefined) {
      return null;
    }
    const selected = editorSubject(context, source, source.selectedText());
    setSource(selected.uri, undefined, selected.offset);
    return selected.subject;
  });

  panel.rpc.onRequest('loadFromFile', async () => {
    const request = ++sourceRequest;
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: context.l10n.t('Use as subject'),
    });
    const uri = picked?.[0];
    if (uri === undefined || request !== sourceRequest) {
      return null;
    }

    const subject = await readSubject(context, uri);
    if (subject === undefined || request !== sourceRequest) {
      return null;
    }

    // A relative pattern can watch a picked file outside the workspace. A
    // name containing glob syntax needs an exact URI check in the listener.
    const name = subject.name;
    const watcher = context.watchers.watch({
      patterns: {
        baseUri: vscode.Uri.joinPath(uri, '..'),
        pattern: /[*?[\]{}]/u.test(name) ? '*' : name,
      },
      debounceDelay: 300,
      maxWait: 1000,
      events: ['create', 'change'],
    });
    follow(
      watcher,
      async () => ({
        name,
        text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)),
      }),
      uri
    );

    return subject;
  });

  panel.rpc.onRequest('loadFromGlob', async () => {
    const request = ++sourceRequest;
    const glob = await context.ask.text({
      prompt: context.l10n.t('Glob pattern, relative to the workspace'),
      placeHolder: 'logs/**/*.log',
      value: '**/*.log',
      validate: (value) => validateWorkspaceGlob(value, context.l10n),
    });
    if (glob === undefined || request !== sourceRequest) {
      return null;
    }

    const subject = await readGlob(context, glob.trim());
    if (subject === undefined || request !== sourceRequest) {
      return null;
    }

    // Unlike the single-file case, this genuinely needs the batching watcher:
    // a rotating log directory produces bursts of events across many paths, and
    // re-reading every file once per burst is the point of the debounce.
    const watcher = context.watchers.watch({
      patterns: glob.trim(),
      ignorePatterns: ['**/node_modules/**', '**/.git/**'],
      debounceDelay: 500,
      maxBatchSize: 200,
    });
    follow(watcher, () => readGlob(context, glob.trim(), false));

    return subject;
  });

  panel.rpc.onRequest('revealMatch', async ({ index, length }) => {
    if (boundDocument === undefined) {
      return null;
    }
    const offset = boundOffset + index;
    const document = await vscode.workspace.openTextDocument(boundDocument);
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: true,
    });
    const range = new vscode.Range(
      document.positionAt(offset),
      document.positionAt(offset + length)
    );
    editor.selection = new vscode.Selection(range.start, range.end);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    return null;
  });

  const nonce = generateNonce();
  await panel.setHtmlFromTemplate('media/webview/regex-tester.html', {
    csp: generateCSP(panel, { nonce }),
    nonce,
    title: context.l10n.t('Regex Tester'),
    patternLabel: context.l10n.t('Pattern'),
    flagsLabel: context.l10n.t('Flags'),
    subjectLabel: context.l10n.t('Subject text'),
    fromEditorLabel: context.l10n.t('From editor'),
    fromFileLabel: context.l10n.t('From file…'),
    fromGlobLabel: context.l10n.t('From glob…'),
    noMatchesLabel: context.l10n.t('No matches'),
  });
}

/** Reads a file as the subject, under a progress notification. */
async function readSubject(context: TesterServices, uri: vscode.Uri): Promise<Subject | undefined> {
  return context.operations.run('regexTester.readSubject', (operation) =>
    operation.progress.run(
      { title: context.l10n.t('Loading subject text…'), cancellable: true },
      async (progress, signal) => {
        // A file name can hold what VS Code draws as a link.
        progress.report({ message: plainText(uri.path.split('/').pop() ?? '') });

        const bytes = await vscode.workspace.fs.readFile(uri);
        if (signal.aborted) {
          return undefined;
        }
        return {
          name: uri.path.split('/').pop() ?? context.l10n.t('file'),
          text: new TextDecoder().decode(bytes),
        };
      }
    )
  );
}

/**
 * Files a glob subject will concatenate.
 *
 * The subject is held as one string in the webview and re-scanned on every
 * keystroke, so this is a usability limit as much as a memory one.
 */
const GLOB_FILE_LIMIT = 50;

/**
 * Concatenates every file matching `glob` into one subject.
 *
 * Each file is prefixed with its relative path, so a match found in the tester
 * can be traced back to where it came from.
 */
async function readGlob(
  context: TesterServices,
  glob: string,
  notifyIfEmpty = true
): Promise<Subject | undefined> {
  const found = await vscode.workspace.findFiles(glob, '**/node_modules/**', GLOB_FILE_LIMIT);
  if (found.length === 0 && notifyIfEmpty) {
    context.notify.warn(context.l10n.t('No files matched that pattern.'), { wait: false });
    return undefined;
  }

  return context.operations.run('regexTester.readGlob', (operation) =>
    operation.progress.run(
      { title: context.l10n.t('Loading subject text…'), cancellable: true },
      async (progress, signal) => {
        const parts: string[] = [];

        for (const [index, uri] of found.entries()) {
          if (signal.aborted) {
            return undefined;
          }
          progress.report({
            message: plainText(context.workspace.relativePath(uri)),
            increment: 100 / found.length,
          });
          try {
            const bytes = await vscode.workspace.fs.readFile(uri);
            parts.push(
              `# ${context.workspace.relativePath(uri)}\n${new TextDecoder().decode(bytes)}`
            );
          } catch (error) {
            // A file that vanished between the scan and the read is not worth
            // failing the whole subject over.
            context.logger.debug('Skipped a file while building a glob subject', {
              index,
              error: String(error),
            });
          }
        }

        return {
          name: context.l10n.plural(parts.length, {
            one: context.l10n.t('{count} file'),
            other: context.l10n.t('{count} files'),
          }),
          text: parts.join('\n\n'),
        };
      }
    )
  );
}

/** Points at the setting, since raising it is the only real remedy. */
async function warnAboutTimeout(context: TesterServices, timeoutMs: number): Promise<void> {
  const action = await context.notify.warn(
    context.l10n.t('The pattern did not finish within {0}ms and was abandoned.', String(timeoutMs)),
    { actions: [{ title: context.l10n.t('Open setting'), value: 'settings' as const }] }
  );
  if (action === 'settings') {
    await context.commands.execute(
      'workbench.action.openSettings',
      `${EXTENSION_ID}.${CONFIG.REGEX_TIMEOUT}`
    );
  }
}

/** Closes the panel, if open. Called on deactivation. */
export function disposeRegexTester(): void {
  current?.panel.dispose();
  current = undefined;
}
