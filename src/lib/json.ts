/**
 * JSON reformatting.
 *
 * All three operations check the text with `JSON.parse`, so invalid input
 * fails before the editor is touched. `JSON.parse`'s own message ("Unexpected
 * token } in JSON at position 42") is the most useful thing to show the
 * user, so it is preserved rather than replaced.
 *
 * What they write is made of the tokens of the text, not of the value that was
 * parsed. A JavaScript value rounds a large number, puts a key such as `"2"` in
 * front of the others and has a key once that the text has twice, and writing
 * it out again would change all of that.
 */

/** Thrown when input is not parseable JSON. Carries the parser's own message. */
export class JsonParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonParseError';
  }
}

/** Fails with the parser's own message if the text is not JSON. */
function check(input: string): void {
  try {
    JSON.parse(input);
  } catch (error) {
    throw new JsonParseError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Checks a text the way VS Code does for its languages JSON and "JSON with
 * Comments". The latter also allows a comma after the last item.
 *
 * @throws {JsonParseError} With the parser's message.
 */
export function validateJson(input: string, withComments = false): void {
  try {
    check(input);
  } catch (error) {
    if (!withComments) {
      throw error;
    }
    check(withoutComments(input));
  }
}

/** Puts spaces for the comments and the last commas, so every position stays as it is. */
function withoutComments(input: string): string {
  const blanks: [start: number, end: number][] = [];
  /** The sign or value before this place, by its last character. */
  let previous = '';
  /** A comma after a value that nothing has followed so far. */
  let comma = -1;
  let end: number;
  for (let start = 0; start < input.length; start = end) {
    const char = input[start] as string;
    end = start + 1;
    if (char === '/') {
      const commentEnd = endOfComment(input, start);
      if (commentEnd > 0) {
        end = commentEnd;
        blanks.push([start, end]);
        continue;
      }
    }
    if (char <= ' ') {
      continue;
    }
    if (char === '"') {
      end = endOfString(input, start);
    } else if ((char === ']' || char === '}') && comma >= 0) {
      blanks.push([comma, comma + 1]);
    }
    comma = char === ',' && !'[{:,'.includes(previous) ? start : -1;
    previous = char;
  }

  let output = '';
  let copied = 0;
  for (const [start, end] of blanks.sort((a, b) => a[0] - b[0])) {
    output += input.slice(copied, start) + input.slice(start, end).replace(/[^\r\n]/g, ' ');
    copied = end;
  }
  return output + input.slice(copied);
}

/** The place after the comment at `start`, or -1 if there is none or it is not closed. */
function endOfComment(text: string, start: number): number {
  if (text.startsWith('//', start)) {
    const lineBreak = /[\r\n]/g;
    lineBreak.lastIndex = start;
    return lineBreak.exec(text)?.index ?? text.length;
  }
  if (text.startsWith('/*', start)) {
    const end = text.indexOf('*/', start + 2);
    return end < 0 ? -1 : end + 2;
  }
  return -1;
}

/**
 * The strings, numbers, words and signs of a text that is known to be JSON.
 *
 * A string is written as `JSON.stringify` does it, so `"\u3042\/"` is `"あ/"`.
 */
function* tokensOf(text: string): Generator<string> {
  let start = 0;
  while (start < text.length) {
    const first = text.charCodeAt(start);
    let end = start + 1;
    if (first === QUOTE) {
      end = endOfString(text, start);
      const token = text.slice(start, end);
      // Without an escape or a surrogate there is nothing to write differently.
      yield /[\\\ud800-\udfff]/.test(token) ? JSON.stringify(JSON.parse(token)) : token;
    } else if (first > SPACE) {
      // A sign is one character. A number or a word ends at the next sign or space.
      if (!SIGNS.includes(text[start] as string)) {
        while (end < text.length && !isEndOfWord(text.charCodeAt(end))) {
          end++;
        }
      }
      yield text.slice(start, end);
    }
    start = end;
  }
}

const SIGNS = '{}[],:';
const QUOTE = 0x22;
const COMMA = 0x2c;
/** No space of JSON is above it, and no other character of JSON is below. */
const SPACE = 0x20;
const CLOSING_BRACKET = 0x5d;
const CLOSING_BRACE = 0x7d;

function isEndOfWord(char: number): boolean {
  return char <= SPACE || char === COMMA || char === CLOSING_BRACKET || char === CLOSING_BRACE;
}

/** The place after the quote that closes the string at `start`, or the end of the text. */
function endOfString(text: string, start: number): number {
  for (let quote = text.indexOf('"', start + 1); quote >= 0; quote = text.indexOf('"', quote + 1)) {
    let backslashes = 0;
    while (text[quote - 1 - backslashes] === '\\') {
      backslashes++;
    }
    // Two backslashes are one that is escaped. One that is left escapes the quote.
    if (backslashes % 2 === 0) {
      return quote + 1;
    }
  }
  return text.length;
}

/** Writes JSON in the layout of `JSON.stringify`. */
function layOut(text: string, indent: number | '\t'): string {
  // `JSON.stringify` indents by ten spaces at most.
  const unit = indent === '\t' ? indent : ' '.repeat(Math.min(10, Math.max(0, indent)));
  const colon = unit === '' ? ':' : ': ';
  const lineBreaks: string[] = [];
  const lineBreak = (depth: number): string =>
    (lineBreaks[depth] ??= unit === '' ? '' : `\n${unit.repeat(depth)}`);

  let output = '';
  let depth = 0;
  let previous = '';
  for (const token of tokensOf(text)) {
    const isFirst = previous === '{' || previous === '[';
    if (token === '}' || token === ']') {
      depth--;
      // An empty object or array stays on its line.
      output += isFirst ? token : lineBreak(depth) + token;
    } else {
      if (isFirst || previous === ',') {
        output += lineBreak(depth);
      }
      output += token === ':' ? colon : token;
      if (token === '{' || token === '[') {
        depth++;
      }
    }
    previous = token;
  }
  return output;
}

/** An object or an array that is being read. */
interface Container {
  /** The members of an object up to the last comma. An array has none. */
  readonly members: { readonly key: string; readonly text: string }[] | undefined;
  /** The key of the member at hand. */
  key: string;
  /** What was read of the member at hand, or of the array. */
  text: string;
}

/**
 * Puts the members of every object in the order of their keys.
 *
 * It works from the inside out and does not call itself, since a deeply nested
 * text would exhaust the stack.
 */
function sortMembers(text: string): string {
  const outer: Container[] = [];
  let current: Container = { members: undefined, key: '', text: '' };

  for (const token of tokensOf(text)) {
    const { members } = current;
    if (token === '{' || token === '[') {
      outer.push(current);
      current =
        token === '{'
          ? { members: [], key: '', text: '' }
          : { members: undefined, key: '', text: token };
    } else if (token === '}' || token === ']') {
      const value = members === undefined ? current.text + token : joinMembers(members, current);
      current = outer.pop() as Container;
      current.text += value;
    } else if (token === ',' && members !== undefined) {
      members.push({ key: current.key, text: current.text });
      current.text = '';
    } else {
      if (token === ':') {
        current.key = JSON.parse(current.text) as string;
      }
      current.text += token;
    }
  }
  return current.text;
}

/** Writes an object with its members in order, once its last one was read. */
function joinMembers(members: NonNullable<Container['members']>, last: Container): string {
  if (last.text !== '') {
    members.push({ key: last.key, text: last.text });
  }
  // By UTF-16 code unit. A key that is there twice keeps its order.
  members.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let text = '{';
  for (const [index, member] of members.entries()) {
    text += index === 0 ? member.text : `,${member.text}`;
  }
  return `${text}}`;
}

/**
 * Re-indents JSON.
 *
 * @param input - JSON text
 * @param indent - Spaces per level, or `'\t'` for tab indentation
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function formatJson(input: string, indent: number | '\t' = 2): string {
  check(input);
  return layOut(input, indent);
}

/**
 * Strips all insignificant whitespace from JSON.
 *
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function minifyJson(input: string): string {
  return formatJson(input, 0);
}

/**
 * Sorts every object's keys by UTF-16 code unit, preserving array order, and re-indents.
 *
 * @param input - JSON text
 * @param indent - Spaces per level, or `'\t'` for tab indentation
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function sortJsonKeys(input: string, indent: number | '\t' = 2): string {
  check(input);
  return layOut(sortMembers(input), indent);
}

/** Values of the `quickUtils.jsonIndent` setting. */
export type JsonIndentSetting = 'editor' | '2' | '4' | 'tab';

/**
 * Resolves the indent setting to what the functions above take.
 *
 * `'editor'` follows `editor.tabSize`, so reformatted JSON matches the
 * surrounding file without the user configuring indentation twice.
 *
 * @param setting - The `quickUtils.jsonIndent` value
 * @param tabSize - Current `editor.tabSize`
 */
export function resolveIndent(setting: JsonIndentSetting, tabSize: number): number | '\t' {
  switch (setting) {
    case 'tab':
      return '\t';
    case '2':
      return 2;
    case '4':
      return 4;
    case 'editor':
      // A hand-edited editor.tabSize can be anything. A width above ten is
      // clamped above, but a negative or fractional one would silently mean "no
      // indent", so it is normalised here instead.
      return Number.isFinite(tabSize) && tabSize >= 1 ? Math.floor(tabSize) : 2;
  }
}
