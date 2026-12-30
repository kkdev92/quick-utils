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
  defineWebviewProtocol,
  generateCSP,
  generateNonce,
  plainText,
  s,
  type ActiveEditor,
  type ManagedFileWatcher,
  type ManagedWebviewPanel,
} from '@kkdev92/vscode-ext-kit';

import { CONFIG, EXTENSION_ID, REGEX_MATCH_LIMIT, REGEX_TESTER_VIEW_TYPE } from '../core/constants';
import type { TesterServices } from '../core/services';
import { withLineFeeds } from '../lib/lineBreaks';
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
 * What the page sends, held to a schema: it runs script, so its messages are
 * input rather than arguments. The person types the pattern and the flags, so
 * what is wrong with those is for the handler to say.
 */
export const RegexTesterProtocol = defineWebviewProtocol<RegexTesterSchema>({
  hostRequests: {
    test: s.object({ pattern: s.string(), flags: s.string(), input: s.string() }),
    revealMatch: s.object({ index: s.number({ integer: true, min: 0 }), length: s.number({ integer: true, min: 0 }) }),
  },
});

type TesterPanel = ManagedWebviewPanel<RegexTesterSchema>;

interface EditorSubject {
  readonly subject: Subject;
  readonly uri: vscode.Uri | undefined;
  readonly offset: number;
}

/** Where a subject was taken from, so that a match can be shown there. */
interface Source {
  readonly uri: vscode.Uri;
  /** Where the subject starts in the document. */
  readonly offset: number;
  readonly text: string;
}

function sourceOf({ uri, offset, subject }: EditorSubject): Source | undefined {
  return uri === undefined ? undefined : { uri, offset, text: subject.text };
}

/** At most one tester panel exists; a second invocation reveals the first. */
let current: { panel: TesterPanel; useSelection(selection: EditorSubject): void } | undefined;

/** What a subject is read from: a document, and what is selected in its editor. */
type SourceEditor = Pick<ActiveEditor, 'document' | 'selections'>;

/** The text that is selected in the editor, or all of it when none is. */
function editorSubject(
  context: TesterServices,
  { document, selections: [selection] }: SourceEditor
): EditorSubject {
  const uri = document.isUntitled ? undefined : document.uri;
  const selected = selection === undefined ? '' : document.text(selection);
  const start = selected.length > 0 ? selection?.start : undefined;
  return {
    subject: {
      name: uri?.path.split('/').pop() ?? context.l10n.t('editor'),
      text: selected || document.text(),
    },
    uri: uri === undefined ? undefined : vscode.Uri.parse(uri.toString()),
    offset: start === undefined ? 0 : (document.offsetsAt([start])[0] ?? 0),
  };
}

/** Captures the selection before revealing the tester changes focus. */
export async function testSelection(context: TesterServices, editor: ActiveEditor): Promise<void> {
  if (editor.selectedText().length === 0) {
    context.notify.info(context.l10n.t('Select some text first.'), { wait: false });
    return;
  }
  await openRegexTester(context, editorSubject(context, editor));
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

  const panel = context.webviews.openPanel({
    protocol: RegexTesterProtocol,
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

  let source: Source | undefined;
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

  function setSource(next?: Source, watcher?: ManagedFileWatcher): void {
    sending?.abort();
    sending = undefined;
    pending = undefined;
    subjectWatcher?.dispose();
    subjectWatcher = watcher;
    source = next;
  }

  function useSelection(selected: EditorSubject): void {
    ++sourceRequest;
    setSource(sourceOf(selected));
    pending = selected.subject;
    void deliverSelection();
  }

  // The buttons of the tester give it the focus, and while a panel has it VS Code
  // counts no editor as the active one. So the last one that was is kept.
  let lastEditor: ActiveEditor | undefined;
  function keepEditor(editor: ActiveEditor | undefined): void {
    // The Output panel counts as an editor too, and is not what the button means.
    // A log that was opened in an editor is: that one has a column.
    const inPanel =
      editor?.document.uri.scheme === 'output' &&
      vscode.window.activeTextEditor?.viewColumn === undefined;
    if (editor !== undefined && !inPanel) {
      lastEditor = editor;
    }
  }
  keepEditor(context.editors.active);
  const editorChanges = context.editors.onDidChangeActive(keepEditor);

  function sourceEditor(): SourceEditor | undefined {
    if (lastEditor !== undefined && !lastEditor.document.isClosed) {
      return lastEditor;
    }
    // A tester that came back with its window has not seen one yet. The editors
    // that are not in a column belong to something else, such as a panel.
    const shown = vscode.window.visibleTextEditors.find((editor) => editor.viewColumn !== undefined);
    const document = shown && context.editors.document(shown.document.uri);
    return document && { document, selections: shown.selections };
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
    from?: Source
  ): void {
    setSource(from, watcher);
    const uri = from?.uri;
    let revision = 0;
    watcher.onDidChange((events) => {
      if (uri !== undefined && !events.some((event) => event.uri.toString() === uri.toString())) {
        return;
      }
      const requested = ++revision;
      void read()
        .then((subject) => {
          if (subject !== undefined && subjectWatcher === watcher && requested === revision) {
            source = from && { ...from, text: subject.text };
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
    editorChanges.dispose();
    setSource();
    if (current?.panel === panel) {
      current = undefined;
    }
  });

  panel.rpc.onRequest('test', async ({ pattern, flags, input }, operation) => {
    if (pattern.length > 4096 || !/^[gimsuyvd]{0,8}$/.test(flags)) {
      return { matches: [], truncated: false, summary: '', error: context.l10n.t('Invalid request.') };
    }
    if (pattern.length === 0) {
      return { matches: [], truncated: false, summary: '' };
    }

    const timeoutMs = context.config.read().get(CONFIG.REGEX_TIMEOUT);
    try {
      const { matches, truncated } = await context.client.run(
        { pattern, flags, input, limit: REGEX_MATCH_LIMIT },
        timeoutMs,
        operation.signal
      );
      return { matches, truncated, summary: summarise(context, matches.length, truncated) };
    } catch (error) {
      if (operation.signal.aborted) {
        // The panel was closed or the page asked for something else, which is
        // not a failure of the pattern.
        throw error;
      }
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
    const editor = sourceEditor();
    if (editor === undefined) {
      return null;
    }
    const selected = editorSubject(context, editor);
    setSource(sourceOf(selected));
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
      { uri, offset: 0, text: subject.text }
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
    if (source === undefined) {
      return null;
    }
    const { uri, offset, text } = source;
    const document = await vscode.workspace.openTextDocument(uri);

    // The page counts in a text area, which has `\n` for every line break.
    const { text: now, toOriginal, fromOriginal } = withLineFeeds(document.getText());
    const start = fromOriginal(offset);
    if (!now.startsWith(text.replace(/\r\n?/g, '\n'), start)) {
      // It was edited since, and the match can be anywhere by now.
      context.notify.warn(
        context.l10n.t('The document no longer has this subject text. Load it again to jump to a match.'),
        { wait: false }
      );
      return null;
    }

    const shown = vscode.window.visibleTextEditors.find(
      (editor) => editor.document === document && editor.viewColumn !== undefined
    );
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: shown?.viewColumn ?? vscode.ViewColumn.One,
      preserveFocus: true,
    });
    const range = new vscode.Range(
      document.positionAt(toOriginal(start + index)),
      document.positionAt(toOriginal(start + index + length))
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
