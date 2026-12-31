/**
 * Decoding whatever is under the pointer.
 *
 * A base64 blob, a hex dump, a unix timestamp — the same three things this
 * extension already has commands for, except that half the time you only want
 * to *see* the value, not replace it. A hover is the right shape for that: no
 * command, no selection, no edit.
 *
 * **This is the managed raw escape hatch, and the reason is worth stating.**
 * The framework has no model for a hover provider, and inventing a
 * general-purpose one in order to register a single provider would be a worse
 * trade than calling `vscode.languages` here. What the escape hatch buys is
 * that the registration is still owned: it goes into the module's registration
 * scope and is released on shutdown by the same path as everything else, and it
 * appears in the plan as a declared raw registration rather than as a stray
 * `import 'vscode'` somewhere in a feature.
 */

import * as vscode from 'vscode';

import { base64Decode, hexDecode } from '../lib/codec';
import { formatDateTime, parseUnixTimestamp } from '../lib/datetime';
import type { LocalizationService, Logger } from '@kkdev92/vscode-ext-kit';

/** Runs of characters worth trying to decode. */
const CANDIDATE = /[A-Za-z0-9+/=_-]{4,}/u;

/** Digit counts that make a number a plausible date rather than an id. */
const EPOCH = /^\d{9,13}$/u;
/**
 * Four bytes at least. Two that happen to be text are nothing special: `2026`
 * is ` &`, and so are most code points from `0x2020` on.
 */
const HEX = /^(?:0x)?[0-9a-fA-F]{8,}$/u;
/** An id, or a number such as `4028235e38`. A longer run of digits may be text again. */
const NUMBER = /^(?:\d{1,13}|\d+[eE]\d+)$/u;
/** `word`, `Word` or `WORD`. */
const PLAIN_WORD = /^(?:[A-Z]?[a-z]+|[A-Z]+)$/u;

/** One decoded reading of the token, or nothing when it does not apply. */
export type Reading = { readonly kind: string; readonly value: string } | undefined;

/**
 * Whether a decoded string is text, rather than bytes that happened to decode.
 *
 * A control character is the giveaway: a sha256 digest is valid hex and means
 * nothing as text, and showing the mojibake would be worse than showing
 * nothing. Tab, newline and carriage return are allowed through — a decoded
 * snippet legitimately contains those, and rejecting them would drop exactly
 * the multi-line payloads this is most useful for.
 *
 * A code-point scan rather than a regex, because a character class of control
 * characters is unreadable however it is written, which is what
 * `no-control-regex` exists to stop.
 */
function readable(text: string): boolean {
  if (text.length === 0) {
    return false;
  }
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const isWhitespace = code === 0x09 || code === 0x0a || code === 0x0d;
    if (!isWhitespace && (code < 0x20 || code === 0x7f)) {
      return false;
    }
  }
  return true;
}

/**
 * Reads a token as a unix timestamp.
 *
 * Digit count is the only signal available — `1700000000` is a plausible date
 * and a plausible identifier — so the bound is what keeps every long number in
 * the file from sprouting a hover.
 */
function asEpoch(token: string, l10n: LocalizationService): Reading {
  if (!EPOCH.test(token)) {
    return undefined;
  }
  try {
    // Local time, like every other date this extension renders: the hover is
    // read next to a clock, not next to a log timestamp.
    return {
      kind: l10n.t('Unix timestamp'),
      value: formatDateTime('YYYY-MM-DD HH:mm:ss', parseUnixTimestamp(token)),
    };
  } catch {
    return undefined;
  }
}

/** Reads a token as hex bytes, when they spell out text. */
function asHex(token: string, l10n: LocalizationService): Reading {
  const digits = token.startsWith('0x') ? token.slice(2) : token;
  if (!HEX.test(token) || digits.length % 2 !== 0 || NUMBER.test(token)) {
    return undefined;
  }
  try {
    const text = hexDecode(digits);
    return readable(text) ? { kind: l10n.t('Hex'), value: text } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a token has more of base64 than its alphabet.
 *
 * Any four letters are three bytes, and those are text by chance often enough:
 * `file`, `List` and `System` all decode. A word has no padding, though, and no
 * digit once it has some length. `alt=` and `Visible=` are attributes.
 */
function looksLikeBase64(token: string): boolean {
  const padding = token.indexOf('=');
  if (padding >= 0) {
    return token.length % 4 === 0 && !PLAIN_WORD.test(token.slice(0, padding));
  }
  return token.length >= 24 || (token.length >= 8 && /\d/u.test(token));
}

/** Reads a token as base64, when it decodes to something printable. */
function asBase64(token: string, l10n: LocalizationService): Reading {
  if (!looksLikeBase64(token)) {
    return undefined;
  }
  try {
    const text = base64Decode(token);
    return readable(text) ? { kind: l10n.t('Base64'), value: text } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The whole of the decision, so it can be checked without an editor.
 *
 * Order matters: a run of digits is a timestamp before it is hex, because a
 * timestamp is what someone pasting `1700000000` meant.
 */
export function readToken(token: string, l10n: LocalizationService): Reading {
  return asEpoch(token, l10n) ?? asHex(token, l10n) ?? asBase64(token, l10n);
}

/**
 * A fence long enough that `text` cannot close it.
 *
 * CommonMark ends a fenced block at the first fence *at least as long* as the
 * one that opened it, so three backticks are only safe for content that has
 * none. This content is a decoded blob out of whatever file is open — a token
 * that decodes to ``` closes the block early and everything after it renders as
 * markdown. `isTrusted` is left false, so that stops short of running a
 * `command:` link, but it still lets a file put arbitrary formatting and links
 * in a hover, which is not what a hover over a hex dump should be able to do.
 */
export function fenceFor(text: string): string {
  const longest = [...text.matchAll(/`+/gu)].reduce((max, [run]) => Math.max(max, run.length), 0);
  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * Registers the hover provider.
 *
 * `{ scheme: '*' }` rather than a language list: what matters is the shape of
 * the text, and a token in a log file is exactly as worth decoding as one in
 * TypeScript.
 */
export function registerDecodeHover(l10n: LocalizationService, logger: Logger): vscode.Disposable {
  return vscode.languages.registerHoverProvider(
    { scheme: '*' },
    {
      provideHover(document, position): vscode.Hover | undefined {
        const range = document.getWordRangeAtPosition(position, CANDIDATE);
        if (range === undefined) {
          return undefined;
        }

        const reading = readToken(document.getText(range), l10n);
        if (reading === undefined) {
          return undefined;
        }

        logger.trace('hover decoded', { kind: reading.kind });
        const content = new vscode.MarkdownString();
        content.appendMarkdown(`**${reading.kind}**\n\n`);
        // A fenced block, not inline markdown: this is arbitrary text out of
        // the user's document, and a MarkdownString renders what it is given.
        // `appendCodeblock` is not used because it looks for backticks at the
        // start of a line only, and a fence that is indented by up to three
        // spaces closes the block as well. `fenceFor` picks one it cannot close.
        const fence = fenceFor(reading.value);
        content.appendMarkdown(`${fence}\n${reading.value}\n${fence}`);
        return new vscode.Hover(content, range);
      },
    }
  );
}
