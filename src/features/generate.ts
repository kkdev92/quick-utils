/**
 * Generators: identifiers, passwords, placeholder text and timestamps.
 *
 * Every generator that can produce more than one value per invocation does so
 * per cursor, in a single atomic edit — a multi-cursor "insert UUID" that
 * pasted the same UUID five times would be useless, and five separate edits
 * would need five undos.
 */

import * as vscode from 'vscode';
import {
  WizardStepError,
  inputStep,
  quickpickStep,
  toPickItem,
  type ActiveEditor,
  type StatusBarService,
} from '@kkdev92/vscode-ext-kit';

import type { Services } from '../core/services';

import { translatable } from '../core/i18n';
import { CONFIG } from '../core/constants';
import { DATE_PATTERNS, formatDateTime, parseUnixTimestamp, toUnixSeconds } from '../lib/datetime';
import { PasswordOptionsError, generatePassword, loremIpsum, uuidV4, uuidV7 } from '../lib/generate';
import { captureEditTarget, warnTargetChanged } from './editTarget';
import { fileField } from './transform';
import type { HistoryStore } from './history';

/** Collaborators the generator commands need. */
export interface GenerateContext extends Services {
  history: HistoryStore;
  /** Short-lived confirmations, in the corner. */
  status: StatusBarService;
}

/**
 * Inserts a freshly generated value at every cursor.
 *
 * `applyEdits` rather than repeated `insertAtCursor`: one atomic edit resolves
 * every range against the original document, so ranges later in the file are
 * not shifted by earlier insertions.
 */
async function insertPerCursor(
  editor: ActiveEditor,
  generate: () => string
): Promise<string[]> {
  const values = editor.selections.map(() => generate());
  const applied = await editor.edit(
    editor.selections.map((selection, index) => ({
      range: selection,
      text: values[index] as string,
    }))
  );
  return applied ? values : [];
}

/** Inserts a random (v4) UUID at every cursor. */
export async function insertUuidV4(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  await insertGenerated(context, editor, 'generate.uuidV4', () => uuidV4(), translatable('UUID'));
}

/** Inserts a time-ordered (v7) UUID at every cursor. */
export async function insertUuidV7(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  await insertGenerated(
    context,
    editor,
    'generate.uuidV7',
    () => uuidV7(Date.now()),
    translatable('UUID (v7)')
  );
}

/** Shared tail of the simple generators: insert, confirm, record. */
async function insertGenerated(
  context: GenerateContext,
  editor: ActiveEditor,
  id: string,
  generate: () => string,
  label: string
): Promise<void> {
  const values = await insertPerCursor(editor, generate);
  if (values.length === 0) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  context.status.flash(`$(check) ${context.l10n.t(label)}`, 2000);
  await context.history.add({
    id,
    kind: 'generate',
    timestamp: Date.now(),
    // Only meaningful for a single cursor; several values would be a list, not
    // a value worth re-copying from history.
    ...(values.length === 1 ? { output: values[0] } : {}),
    ...fileField(editor),
  });
}

/** Character classes offered by the password wizard. */
const PASSWORD_CLASSES = [
  { key: 'lowercase', label: translatable('Lowercase (a–z)') },
  { key: 'uppercase', label: translatable('Uppercase (A–Z)') },
  { key: 'digits', label: translatable('Digits (0–9)') },
  { key: 'symbols', label: translatable('Symbols') },
  { key: 'excludeAmbiguous', label: translatable('Exclude look-alike characters (Il1O0`\'")') },
] as const;

type PasswordClassKey = (typeof PASSWORD_CLASSES)[number]['key'];

/**
 * Asks for a length and character classes, then inserts a password.
 *
 * The generated value is deliberately not recorded in history: a password in a
 * log that persists across sessions is exactly the thing history should not
 * hold.
 */
export async function insertPassword(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  const defaultLength = context.config.read().get(CONFIG.PASSWORD_LENGTH);

  let result;
  try {
    result = await context.ask.wizard()
      .step(
        'length',
        inputStep({
          prompt: context.l10n.t('Password length'),
          value: () => String(defaultLength),
          validate: (value) => {
            const parsed = Number(value);
            if (!Number.isInteger(parsed) || parsed < 8 || parsed > 128) {
              return context.l10n.t('Enter a whole number between 8 and 128.');
            }
            return undefined;
          },
        })
      )
      .step(
        'classes',
        quickpickStep({
          canPickMany: true,
          placeholder: context.l10n.t('Character classes to include'),
          items: () =>
            PASSWORD_CLASSES.map((entry) =>
              toPickItem<PasswordClassKey>(entry.key, {
                label: context.l10n.t(entry.label),
                picked: entry.key !== 'excludeAmbiguous',
              })
            ),
        })
      )
      .run({ title: context.l10n.t('Generate Password') });
  } catch (error) {
    if (error instanceof WizardStepError) {
      context.logger.error('Wizard step failed', error, { step: error.atKey });
      context.notify.error(context.l10n.t('Could not build the password options.'), { wait: false });
      return;
    }
    throw error;
  }

  if (!result.ok) {
    return;
  }

  const selected = new Set<PasswordClassKey>(result.value.classes);
  let password: string;
  try {
    password = generatePassword({
      length: Number(result.value.length),
      lowercase: selected.has('lowercase'),
      uppercase: selected.has('uppercase'),
      digits: selected.has('digits'),
      symbols: selected.has('symbols'),
      excludeAmbiguous: selected.has('excludeAmbiguous'),
    });
  } catch (error) {
    if (error instanceof PasswordOptionsError) {
      context.notify.error(error.message, { wait: false });
      return;
    }
    throw error;
  }

  const applied = await editor.insertAtCursor(password);
  if (!applied) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }
  context.status.flash(`$(shield) ${context.l10n.t('Password inserted')}`, 2000);
}

/** Asks how many paragraphs, then inserts placeholder text. */
export async function insertLorem(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  const picked = await context.ask.one(
    [1, 2, 3, 5, 10].map((count) =>
      toPickItem(count, {
        label: context.l10n.plural(count, {
          one: context.l10n.t('{count} paragraph'),
          other: context.l10n.t('{count} paragraphs'),
        }),
        icon: 'note',
      })
    ),
    { placeHolder: context.l10n.t('How many paragraphs?') }
  );
  if (picked === undefined) {
    return;
  }

  const text = loremIpsum(picked.value);
  const start = (editor.selections[0]?.start ?? { line: 0, character: 0 });
  if (!(await editor.insertAtCursor(text))) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  // Put the cursor back where the insertion began so the user is looking at
  // the top of what they just inserted, not the bottom of it.
  editor.moveCursor(start);
  await context.history.add({
    id: 'generate.lorem',
    kind: 'generate',
    timestamp: Date.now(),
    ...fileField(editor),
  });
}

/** Sentinel values in the date-pattern picker. */
const CUSTOM_PATTERN = '\u0000custom';
const LOCALE_PATTERN = '\u0000locale';

/**
 * Asks for a date format, then inserts the current date and time.
 *
 * Alongside the configured patterns there are two special entries: a custom
 * pattern typed in on the spot, and the editor's own locale formatting — which
 * is the right answer when the text is prose rather than a machine-readable
 * timestamp.
 */
export async function insertDateTime(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  const now = new Date();
  const patterns = context.config.read().get(CONFIG.DATE_PATTERNS);
  const offered = patterns.length > 0 ? patterns : [...DATE_PATTERNS];

  let result;
  try {
    result = await context.ask.wizard()
      .step(
        'pattern',
        quickpickStep({
          placeholder: context.l10n.t('Select a date format'),
          items: () => [
            ...offered.map((pattern) =>
              toPickItem(pattern, {
                label: formatDateTime(pattern, now),
                description: pattern,
                icon: 'calendar',
              })
            ),
            toPickItem(LOCALE_PATTERN, {
              label: context.l10n.date(now, { dateStyle: 'long', timeStyle: 'short' }),
              description: context.l10n.t("Editor's display language"),
              icon: 'globe',
            }),
            toPickItem(CUSTOM_PATTERN, {
              label: context.l10n.t('Custom pattern…'),
              icon: 'edit',
              alwaysShow: true,
            }),
          ],
        })
      )
      .optionalStep(
        'custom',
        inputStep({
          prompt: context.l10n.t('Pattern, e.g. YYYY-MM-DD[T]HH:mm:ssZ'),
          value: (state) => (state.pattern === CUSTOM_PATTERN ? (offered[0] ?? '') : ''),
          validate: (value) =>
            value.trim().length === 0 ? context.l10n.t('Enter a pattern.') : undefined,
        }),
        { skip: (state) => state.pattern !== CUSTOM_PATTERN }
      )
      .run({ title: context.l10n.t('Insert Date / Time') });
  } catch (error) {
    if (error instanceof WizardStepError) {
      context.logger.error('Wizard step failed', error, { step: error.atKey });
      context.notify.error(context.l10n.t('Could not build the date format list.'), { wait: false });
      return;
    }
    throw error;
  }

  if (!result.ok) {
    return;
  }

  const { pattern, custom } = result.value;
  const text =
    pattern === LOCALE_PATTERN
      ? context.l10n.date(now, { dateStyle: 'long', timeStyle: 'short' })
      : formatDateTime(pattern === CUSTOM_PATTERN ? (custom ?? '') : pattern, now);

  if (!(await editor.insertAtCursor(text))) {
    context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
    return;
  }

  await context.history.add({
    id: 'generate.date',
    kind: 'generate',
    timestamp: Date.now(),
    output: text,
    ...fileField(editor),
  });
}

/**
 * Reads a Unix timestamp and shows what it means, offering to replace the
 * selection with a readable form.
 *
 * The selection seeds the input, because the common case is "I am looking at
 * `1767225600` in a log and want to know when that was".
 */
export async function convertTimestamp(
  context: GenerateContext,
  editor: ActiveEditor
): Promise<void> {
  const isCurrent = captureEditTarget(editor, 'primary');
  const selection = editor.selections[0];
  const selected = editor.selectedText().trim();

  const entered = await context.ask.text({
    prompt: context.l10n.t('Unix timestamp in seconds or milliseconds'),
    value: /^\d+$/.test(selected) ? selected : String(toUnixSeconds(new Date())),
    validate: (value) => (/^\d+$/.test(value.trim()) ? undefined : context.l10n.t('Enter digits only.')),
  });
  if (entered === undefined) {
    return;
  }

  let date: Date;
  try {
    date = parseUnixTimestamp(entered);
  } catch (error) {
    context.notify.error(error instanceof Error ? error.message : String(error), { wait: false });
    return;
  }

  const iso = date.toISOString();
  const local = formatDateTime('YYYY-MM-DD HH:mm:ssZ', date);
  const elapsedDays = Math.round((date.getTime() - Date.now()) / 86_400_000);

  const action = await context.notify.info(`${local} · ${context.l10n.relativeTime(elapsedDays, 'day')}`, {
    detail: iso,
    actions: [
      { title: context.l10n.t('Replace selection'), value: 'replace' as const },
      { title: context.l10n.t('Copy ISO 8601'), value: 'copy' as const },
    ],
  });

  if (action === 'copy') {
    await vscode.env.clipboard.writeText(iso);
    context.announce(`$(clippy) ${context.l10n.t('Copied')}`, 1500);
    return;
  }

  if (action === 'replace') {
    const isCaret =
      selection === undefined ||
      (selection.start.line === selection.end.line &&
        selection.start.character === selection.end.character);
    if (isCaret) {
      context.notify.error(context.l10n.t('Select the timestamp you want to replace.'), { wait: false });
      return;
    }
    // The notification can be answered long after, when other text is there.
    if (!isCurrent()) {
      return warnTargetChanged(context);
    }
    if (!(await editor.replace(selection, local))) {
      context.notify.error(context.l10n.t('The editor rejected the edit. The file may be read-only.'), { wait: false });
      return;
    }
    await context.history.add({
      id: 'generate.timestamp',
      kind: 'generate',
      timestamp: Date.now(),
      output: local,
      ...fileField(editor),
    });
  }
}
