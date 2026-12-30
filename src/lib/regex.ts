/**
 * Regular expression matching and replacement.
 *
 * Pure and synchronous. It is run inside the regex worker rather than on the
 * extension host, because there is no way to interrupt a backtracking
 * `RegExp.exec` from the same thread — see `src/regex/client.ts`.
 */

/** One match, in the shape the webview needs to highlight it. */
export interface RegexMatch {
  /** Offset of the match in the subject string, in UTF-16 code units. */
  index: number;
  /** The matched text. */
  text: string;
  /** Capture groups by number, starting at group 1. `undefined` for groups that did not participate. */
  captures: (string | undefined)[];
  /** Named capture groups, or `undefined` if the pattern declares none. */
  groups: Record<string, string | undefined> | undefined;
}

/** Outcome of {@link findMatches}. */
export interface RegexMatchResult {
  matches: RegexMatch[];
  /** True when `limit` was reached and further matches exist. */
  truncated: boolean;
}

/** A stretch of the subject string, in the same offsets as {@link RegexMatch.index}. */
export interface TextSpan {
  start: number;
  end: number;
}

/** Thrown when a pattern or flag string is not accepted by the engine. */
export class RegexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegexError';
  }
}

/**
 * Compiles a pattern.
 *
 * @throws {RegexError} If the pattern or flags are invalid, carrying the
 *   engine's own message — "Invalid regular expression: /(/: Unterminated
 *   group" is more useful than anything this layer could paraphrase.
 */
export function compileRegex(pattern: string, flags: string): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch (error) {
    throw new RegexError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Finds up to `limit` matches.
 *
 * With `within`, a match starts and ends inside one of the spans, which are
 * what the user selected. The text around a span still counts for `^`, `\b`
 * and lookarounds, but a match in it is not looked for: it could take the start
 * of the span with it, and hide a match that lies inside.
 *
 * @param regex - Compiled pattern. Matched globally regardless of the `g`
 *   flag, since a tester showing only the first match of a non-global pattern
 *   would hide most of the answer.
 * @param input - Subject string
 * @param limit - Maximum matches to collect
 * @param within - Where to look, in any order (default: everywhere)
 */
export function findMatches(
  regex: RegExp,
  input: string,
  limit: number,
  within?: readonly TextSpan[]
): RegexMatchResult {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const global = new RegExp(regex.source, flags);
  const matches: RegexMatch[] = [];

  const spans =
    within === undefined
      ? [{ start: 0, end: input.length }]
      : [...within].sort((a, b) => a.start - b.start);

  // The first match after a place is also the first one after every place
  // between the two. So one search serves all the spans in front of it, instead
  // of each of them reading the text to its end.
  let ahead: RegExpExecArray | null | undefined;
  const firstFrom = (at: number): RegExpExecArray | null => {
    if (ahead === undefined || global.sticky || (ahead !== null && ahead.index < at)) {
      ahead = execFrom(global, input, at);
    }
    return ahead;
  };

  for (const span of spans) {
    // Selecting whole lines leaves the end of the selection at the start of the
    // next line. `^` matches there, and belongs to a line that is not selected.
    const endsBeforeLine =
      within !== undefined && span.end > span.start && input[span.end - 1] === '\n';

    let at = span.start;
    while (at <= span.end) {
      let match = firstFrom(at);
      if (match !== null && match.index < span.end && endOf(match) > span.end) {
        match = execFrom(global, input.slice(0, span.end), at);
      }
      if (match === null || endOf(match) > span.end) {
        break;
      }

      const empty = match[0].length === 0;
      if (empty && endsBeforeLine && match.index === span.end) {
        break;
      }
      at = empty ? next(input, match.index, flags) : endOf(match);

      // Two spans that touch share a place, and it is one match.
      const last = matches.at(-1);
      if (empty && last?.text === '' && last.index === match.index) {
        continue;
      }
      if (matches.length >= limit) {
        return { matches, truncated: true };
      }
      matches.push({
        index: match.index,
        text: match[0],
        captures: match.slice(1),
        groups: match.groups === undefined ? undefined : { ...match.groups },
      });
    }
  }

  return { matches, truncated: false };
}

function execFrom(global: RegExp, input: string, at: number): RegExpExecArray | null {
  global.lastIndex = at;
  return global.exec(input);
}

function endOf(match: RegExpExecArray): number {
  return match.index + match[0].length;
}

/**
 * Where to go on after an empty match, which leaves `lastIndex` where it was.
 *
 * One code unit on, or one character when the pattern reads characters. In the
 * middle of a surrogate pair such a pattern goes back to its start, and would
 * find the same empty match for ever.
 */
function next(input: string, at: number, flags: string): number {
  const character = /[uv]/.test(flags) && (input.codePointAt(at) ?? 0) > 0xffff;
  return at + (character ? 2 : 1);
}

/**
 * Replaces every match, honouring `$1`, `$<name>` and `$$` in `replacement`
 * exactly as `String.prototype.replaceAll` does.
 *
 * @throws {RegexError} If the replacement references a group the pattern does
 *   not declare.
 */
export function replaceMatches(regex: RegExp, input: string, replacement: string): string {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  try {
    return input.replace(new RegExp(regex.source, flags), replacement);
  } catch (error) {
    throw new RegexError(error instanceof Error ? error.message : String(error));
  }
}

/** `$` patterns recognised in a replacement string. */
const REPLACEMENT_TOKEN = /\$(?:([$&])|(\d{1,2}))/g;

/** The same, for a pattern that names a group. Without one, `$<` is two characters like any other. */
const NAMED_REPLACEMENT_TOKEN = /\$(?:([$&])|(\d{1,2})|<([^>]*)>)/g;

/**
 * Expands a replacement string against one {@link RegexMatch}.
 *
 * `String.prototype.replace` does this internally, but it only works when the
 * replacement happens in the same call as the match. Applying matches as a
 * `WorkspaceEdit` means each match's replacement text has to be produced
 * separately, from a match that has already been found — so the substitution
 * rules are reimplemented here.
 *
 * Supported: `$$` (a literal `$`), `$&` (the whole match), `$1`–`$99`
 * (numbered groups) and `$<name>` (named groups). `` $` `` and `$'` are not,
 * because the surrounding text is not carried with a match.
 *
 * A number beyond the group count is left as written, and a name that no group
 * has gives nothing, as in the engine. Of two digits that name no group, the
 * first one counts: `$10` is group 1 and a zero when there are fewer than ten.
 */
export function expandReplacement(replacement: string, match: RegexMatch): string {
  const { captures, groups } = match;
  return replacement.replace(
    groups === undefined ? REPLACEMENT_TOKEN : NAMED_REPLACEMENT_TOKEN,
    (token, sign: string | undefined, digits: string | undefined, name: string | undefined) => {
      if (sign !== undefined) {
        return sign === '$' ? '$' : match.text;
      }
      if (digits === undefined) {
        return name !== undefined && groups !== undefined && Object.hasOwn(groups, name)
          ? (groups[name] ?? '')
          : '';
      }

      const used = Number(digits) > captures.length ? digits.slice(0, 1) : digits;
      const index = Number(used);
      if (index < 1 || index > captures.length) {
        return token;
      }
      return (captures[index - 1] ?? '') + digits.slice(used.length);
    }
  );
}
