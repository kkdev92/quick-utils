/**
 * Regex search-and-replace across the active document.
 *
 * Scanning happens in the regex worker, so a pattern that backtracks forever
 * cannot wedge the editor; the edit is applied as one `WorkspaceEdit`, so it
 * is one undo and one entry in the undo stack's label.
 */

import {
  WizardStepError,
  inputStep,
  isCancellation,
  quickpickStep,
  toPickItem,
  type ActiveEditor,
  type StatusBarService,
  type TextRange,
} from '@kkdev92/vscode-ext-kit';

import type { ProgressServices } from '../core/services';

import { CONFIG, MATCH_CONTEXT_CHARS, REGEX_MATCH_LIMIT } from '../core/constants';
import { translatable } from '../core/i18n';
import { RegexError, compileRegex, expandReplacement, type RegexMatch } from '../lib/regex';
import { RegexTimeoutError, type RegexClient } from '../regex/client';
import { captureEditTarget, warnTargetChanged } from './editTarget';

/** Collaborators the replace command needs. */
export interface ReplaceContext extends Pick<ProgressServices,
  'logger' | 'config' | 'notify' | 'announce' | 'ask' | 'editors' | 'l10n' | 'progress'
> {
  client: RegexClient;
  /** Short-lived confirmations, in the corner. */
  status: StatusBarService;
}

/** Optional flags offered in the wizard. `g` is always applied by the scanner. */
const FLAGS = [
  { flag: 'i', label: translatable('Ignore case'), description: 'i' },
  { flag: 'm', label: translatable('Multiline — ^ and $ match line boundaries'), description: 'm' },
  { flag: 's', label: translatable('Dot matches newline'), description: 's' },
  { flag: 'u', label: translatable('Unicode'), description: 'u' },
] as const;

/** Asks for a pattern, flags and replacement, then applies it. */
export async function replaceByPattern(
  context: ReplaceContext,
  editor: ActiveEditor
): Promise<void> {
  const isCurrent = captureEditTarget(editor, 'all');
  let answers;
  try {
    answers = await context.ask.wizard()
      .step(
        'pattern',
        inputStep({
          prompt: context.l10n.t('Regular expression'),
          placeholder: context.l10n.t('e.g. (\\w+)@example\\.com'),
          validate: (value) => {
            if (value.length === 0) {
              return context.l10n.t('Enter a pattern.');
            }
            try {
              compileRegex(value, 'g');
              return undefined;
            } catch (error) {
              return error instanceof RegexError ? error.message : String(error);
            }
          },
        })
      )
      .step(
        'flags',
        quickpickStep({
          canPickMany: true,
          placeholder: context.l10n.t('Flags (optional)'),
          matchOnDescription: true,
          items: () =>
            FLAGS.map((entry) =>
              toPickItem(entry.flag, {
                label: context.l10n.t(entry.label),
                description: entry.description,
              })
            ),
        })
      )
      .step(
        'replacement',
        inputStep({
          prompt: context.l10n.t('Replacement — $1, $<name> and $& are expanded'),
        })
      )
      .run({ title: context.l10n.t('Replace by Pattern') });
  } catch (error) {
    if (error instanceof WizardStepError) {
      context.logger.error('Wizard step failed', error, { step: error.atKey });
      context.notify.error(context.l10n.t('Could not read the replacement options.'), { wait: false });
      return;
    }
    throw error;
  }

  if (!answers.ok) {
    return;
  }
  if (!isCurrent()) {
    return warnTargetChanged(context);
  }

  const { pattern, flags, replacement } = answers.value;
  const text = editor.text();
  const timeoutMs = context.config.read().get(CONFIG.REGEX_TIMEOUT);

  // Non-empty selections narrow the operation; with none, the whole document is
  // in scope.
  const scopes = editor.selections.filter(
    (selection) =>
      selection.start.line !== selection.end.line ||
      selection.start.character !== selection.end.character
  );

  const scan = await scanDocument(context, {
    pattern,
    flags: flags.join(''),
    text,
    timeoutMs,
  });
  if (scan === undefined) {
    return;
  }

  if (!isCurrent()) {
    return warnTargetChanged(context);
  }
  const matches = scopes.length === 0 ? scan.matches : withinScopes(editor, scan.matches, scopes);

  if (matches.length === 0) {
    context.notify.info(context.l10n.t('No matches.'), { wait: false });
    return;
  }

  const counted = context.l10n.plural(matches.length, {
    one: context.l10n.t('Replace {count} match?'),
    other: context.l10n.t('Replace {count} matches?'),
  });
  const proceed = await context.notify.info(scan.truncated ? `${counted} ${truncatedNote(context.l10n)}` : counted, {
    modal: true,
    detail: preview(editor, context.l10n, matches, replacement),
    actions: [{ title: context.l10n.t('Replace'), value: 'replace' as const }],
  });
  if (proceed !== 'replace') {
    return;
  }
  if (!isCurrent()) {
    return warnTargetChanged(context);
  }

  // Every match's start and end resolved in one pass, rather than two
  // `positionAt` calls per match.
  const offsets = matches.flatMap((match) => [match.index, match.index + match.text.length]);
  const positions = editor.positionsAt(offsets);
  const location = editor.location();
  if (location === undefined) {
    context.notify.error(context.l10n.t('Save the file before replacing across it.'), { wait: false });
    return;
  }

  const applied = await context.editors.editFiles(
    matches.map((match, index) => ({
      uri: location.uri,
      range: {
        start: positions[index * 2] as (typeof positions)[number],
        end: positions[index * 2 + 1] as (typeof positions)[number],
      },
      text: expandReplacement(replacement, match),
    })),
    { label: context.l10n.t('Replace by pattern'), isRefactoring: true }
  );

  if (!applied) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  context.status.flash(
    `$(replace-all) ${context.l10n.plural(matches.length, {
      one: context.l10n.t('{count} replacement'),
      other: context.l10n.t('{count} replacements'),
    })}`,
    2500
  );
}

/**
 * Runs the pattern in the worker behind a cancellable progress notification.
 *
 * @returns The matches, or `undefined` when the user cancelled or the scan
 *   failed — both of which have already been reported to the user.
 */
async function scanDocument(
  context: ReplaceContext,
  request: { pattern: string; flags: string; text: string; timeoutMs: number }
): Promise<{ matches: RegexMatch[]; truncated: boolean } | undefined> {
  try {
    const outcome = await context.progress.steps(
      { title: context.l10n.t('Replace by Pattern'), cancellable: true },
      {
        label: context.l10n.t('Scanning'),
        // The signal is the operation's: the progress UI's cancel button, the
        // command being cancelled and the extension stopping all reach the
        // worker the same way.
        run: (signal) =>
          context.client.run(
            {
              pattern: request.pattern,
              flags: request.flags,
              input: request.text,
              limit: REGEX_MATCH_LIMIT,
            },
            request.timeoutMs,
            signal
          ),
      }
    );

    // A cancellation *during* the scan also comes back as `cancelled: true` —
    // only real failures (an invalid pattern, a timeout) reject into the catch
    // below.
    const [result] = outcome.results;
    return outcome.cancelled ? undefined : result;
  } catch (error) {
    reportScanFailure(context, error, request.timeoutMs);
    return undefined;
  }
}

/** Keeps only matches that fall entirely inside one of the selections. */
function withinScopes(
  editor: ActiveEditor,
  matches: readonly RegexMatch[],
  scopes: readonly TextRange[]
): RegexMatch[] {
  // Both ends of every scope in one pass, rather than a lookup per offset.
  const offsets = editor.offsetsAt(scopes.flatMap((scope) => [scope.start, scope.end]));
  const ranges = scopes.map((_scope, index) => ({
    start: offsets[index * 2] ?? 0,
    end: offsets[index * 2 + 1] ?? 0,
  }));

  return matches.filter((match) => {
    const end = match.index + match.text.length;
    return ranges.some((range) => match.index >= range.start && end <= range.end);
  });
}

function truncatedNote(l10n: ProgressServices['l10n']): string {
  return l10n.t('(only the first {0} matches were collected)', String(REGEX_MATCH_LIMIT));
}

/**
 * First few before/after pairs with their surroundings, so the modal shows
 * what is about to happen and *where*.
 *
 * A match that sits on one line is shown with that whole line, which is the
 * context a reader actually wants. A match that spans lines has no single line
 * to show, so it falls back to a fixed window of characters either side.
 */
function preview(
  editor: ActiveEditor,
  l10n: ProgressServices['l10n'],
  matches: readonly RegexMatch[],
  replacement: string
): string {
  const shown = matches.slice(0, 3);
  const positions = editor.positionsAt(
    shown.flatMap((match) => [match.index, match.index + match.text.length])
  );

  const lines = shown.map((match, index) => {
    const start = positions[index * 2];
    const end = positions[index * 2 + 1];
    if (start === undefined || end === undefined) {
      return '';
    }

    const snippet =
      start.line === end.line
        ? editor.line(start.line).trim()
        : `…${editor.textOfOffsets(
            Math.max(0, match.index - MATCH_CONTEXT_CHARS),
            match.index + match.text.length + MATCH_CONTEXT_CHARS
          )}…`;

    return [
      `${l10n.t('Line {0}', String(start.line + 1))}: ${truncate(snippet, 72)}`,
      `  ${truncate(match.text)} → ${truncate(expandReplacement(replacement, match))}`,
    ].join('\n');
  });

  if (matches.length > shown.length) {
    lines.push('…');
  }
  return lines.join('\n');
}

function truncate(text: string, limit = 60): string {
  const single = text.replace(/\s+/g, ' ');
  return single.length <= limit ? single : `${single.slice(0, limit - 1)}…`;
}

/** Turns a scan failure into advice, since the causes need different fixes. */
function reportScanFailure(context: ReplaceContext, error: unknown, timeoutMs: number): void {
  if (isCancellation(error)) {
    return;
  }
  if (error instanceof RegexTimeoutError) {
    context.notify.error(
      context.l10n.t(
        'The pattern did not finish within {0}ms. It is probably backtracking — try anchoring it or making a quantifier less greedy.',
        String(timeoutMs)
      ),
      { wait: false }
    );
    return;
  }
  if (error instanceof RegexError) {
    context.notify.error(error.message, { wait: false });
    return;
  }
  context.logger.error('Regex scan failed', error);
  context.notify.error(context.l10n.t('The pattern could not be run.'), { wait: false });
}

/**
 * Replaces the selection with the list of matches found inside it.
 *
 * "Pull every URL out of this blob" is a real five-minute task that otherwise
 * means a throwaway script. Only the primary selection is used: the pattern is
 * asked for once, and turning several selections into several different lists
 * has no obvious meaning — hence `transformSelection` rather than the
 * all-selections variant.
 *
 * When the pattern declares exactly one capture group, that group is extracted
 * instead of the whole match. `href="([^"]+)"` is asked about the URL, not
 * about the attribute around it.
 */
export async function extractMatches(
  context: ReplaceContext,
  editor: ActiveEditor
): Promise<void> {
  const isCurrent = captureEditTarget(editor, 'primary');
  const subject = editor.selectedText();
  if (subject === '') {
    context.notify.error(context.l10n.t('Select the text to extract from.'), { wait: false });
    return;
  }

  const pattern = await context.ask.text({
    prompt: context.l10n.t('Regular expression'),
    placeHolder: context.l10n.t('e.g. https?://\\S+'),
    validate: (value) => {
      if (value.length === 0) {
        return context.l10n.t('Enter a pattern.');
      }
      try {
        compileRegex(value, 'g');
        return undefined;
      } catch (error) {
        return error instanceof RegexError ? error.message : String(error);
      }
    },
  });
  if (pattern === undefined) {
    return;
  }
  if (!isCurrent()) {
    return warnTargetChanged(context);
  }

  const timeoutMs = context.config.read().get(CONFIG.REGEX_TIMEOUT);

  let scan;
  try {
    scan = await context.client.run(
      { pattern, flags: '', input: subject, limit: REGEX_MATCH_LIMIT },
      timeoutMs
    );
  } catch (error) {
    reportScanFailure(context, error, timeoutMs);
    return;
  }

  if (!isCurrent()) {
    return warnTargetChanged(context);
  }
  if (scan.matches.length === 0) {
    context.notify.info(context.l10n.t('No matches.'), { wait: false });
    return;
  }

  const singleGroup = scan.matches.every((match) => match.captures.length === 1);
  const extracted = scan.matches
    .map((match) => (singleGroup ? (match.captures[0] ?? '') : match.text))
    .join('\n');

  // The matching already happened, in the worker; the callback only has to hand
  // back what replaces the selection.
  if (!(await editor.transformSelection(() => extracted))) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  const counted = `$(list-selection) ${context.l10n.plural(scan.matches.length, {
    one: context.l10n.t('{count} match extracted'),
    other: context.l10n.t('{count} matches extracted'),
  })}`;
  if (scan.truncated) {
    // The edit does not show that there were more matches than it kept.
    context.announce(`${counted} · ${truncatedNote(context.l10n)}`, 2500);
  } else {
    context.status.flash(counted, 2500);
  }
}
