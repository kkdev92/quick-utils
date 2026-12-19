/**
 * JSON reformatting.
 *
 * All three operations round-trip through `JSON.parse`, so invalid input
 * fails before the editor is touched. `JSON.parse`'s own message ("Unexpected
 * token } in JSON at position 42") is the most useful thing to show the
 * user, so it is preserved rather than replaced.
 */

/** Thrown when input is not parseable JSON. Carries the parser's own message. */
export class JsonParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonParseError';
  }
}

// The extension host supports source text access. The ES2022 declarations
// lack the reviver's third argument and rawJSON.
type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
const sourceJson = JSON as JSON & {
  parse(text: string, revive: Reviver): unknown;
  rawJSON(text: string): unknown;
};

function parse(input: string, sortKeys = false): unknown {
  try {
    const revive: Reviver = (_key, value, context) => {
      // The Number may already be rounded. Only emit tokens the parser
      // identified as numbers, including at the root and inside arrays.
      if (typeof value === 'number' && context.source !== undefined) {
        return sourceJson.rawJSON(context.source);
      }
      if (sortKeys && typeof value === 'object' && value !== null && !Array.isArray(value)) {
        // The reviver visits children first. Supply the key order directly
        // to stringify, since rebuilding an object puts index keys first.
        return new Proxy(value, { ownKeys: (target) => Object.keys(target).sort() });
      }
      return value;
    };
    return sourceJson.parse(input, revive);
  } catch (error) {
    throw new JsonParseError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Re-indents JSON.
 *
 * @param input - JSON text
 * @param indent - Spaces per level, or `'\t'` for tab indentation
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function formatJson(input: string, indent: number | '\t' = 2): string {
  return JSON.stringify(parse(input), null, indent);
}

/**
 * Strips all insignificant whitespace from JSON.
 *
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function minifyJson(input: string): string {
  return JSON.stringify(parse(input));
}

/**
 * Sorts every object's keys by UTF-16 code unit, preserving array order, and re-indents.
 *
 * @param input - JSON text
 * @param indent - Spaces per level, or `'\t'` for tab indentation
 * @throws {JsonParseError} If `input` is not valid JSON.
 */
export function sortJsonKeys(input: string, indent: number | '\t' = 2): string {
  return JSON.stringify(parse(input, true), null, indent);
}

/** Values of the `quickUtils.jsonIndent` setting. */
export type JsonIndentSetting = 'editor' | '2' | '4' | 'tab';

/**
 * Resolves the indent setting to what `JSON.stringify` wants.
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
      // A hand-edited editor.tabSize can be anything; JSON.stringify clamps
      // above 10 itself, but a negative or fractional value would silently mean
      // "no indent", so it is normalised here instead.
      return Number.isFinite(tabSize) && tabSize >= 1 ? Math.floor(tabSize) : 2;
  }
}
