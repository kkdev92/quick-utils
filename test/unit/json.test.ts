import { describe, expect, it } from 'vitest';

import {
  JsonParseError,
  formatJson,
  minifyJson,
  resolveIndent,
  sortJsonKeys,
  validateJson,
} from '../../src/lib/json';

describe('JSON numbers', () => {
  const numbers = '[9007199254740993,-9007199254740993,0.1234567890123456789,1e400,1e-400,-0]';

  it('keeps the original digits when formatting a large ID', () => {
    expect(formatJson('{"id":9007199254740993}')).toBe('{\n  "id": 9007199254740993\n}');
  });

  it('minifies without rounding, dropping a sign or turning a number into null', () => {
    expect(minifyJson(`  ${numbers}  `)).toBe(numbers);
    expect(minifyJson('1.2300e+40')).toBe('1.2300e+40');
  });

  it('keeps numbers with their keys and leaves numeric strings alone when sorting', () => {
    expect(sortJsonKeys(`{"z":"9007199254740993","a":${numbers}}`, 0)).toBe(
      `{"a":${numbers},"z":"9007199254740993"}`
    );
  });
});

describe('what JSON.parse would change', () => {
  const each = (run: (input: string) => string) => (input: string) => run(input);
  const operations = [
    ['format', each((input) => formatJson(input, 0))],
    ['minify', each(minifyJson)],
  ] as const;

  it.each(operations)('keeps keys that look like numbers in their place (%s)', (_name, run) => {
    expect(run('{"b":1,"10":2,"2":3}')).toBe('{"b":1,"10":2,"2":3}');
  });

  it.each(operations)('keeps a key that is there twice (%s)', (_name, run) => {
    expect(run('{"a":1,"b":2,"a":3}')).toBe('{"a":1,"b":2,"a":3}');
  });

  it('keeps the sorted order when the result is formatted or minified', () => {
    const sorted = sortJsonKeys('{"2":1,"10":2,"b":3}', 0);
    expect(sorted).toBe('{"10":2,"2":1,"b":3}');
    expect(minifyJson(sorted)).toBe(sorted);
    expect(formatJson(sorted, 0)).toBe(sorted);
  });

  it('keeps both values of a key that is there twice, in their order, when sorting', () => {
    expect(sortJsonKeys('{"b":1,"a":2,"b":3,"a":4}', 0)).toBe('{"a":2,"a":4,"b":1,"b":3}');
  });

  it('writes the escapes of a string as JSON.stringify does', () => {
    const input = String.raw`{"\u0061\/":"\u3042\u0001\ud83d\"\\"}`;
    expect(minifyJson(input)).toBe(JSON.stringify(JSON.parse(input)));
  });

  it('sorts by what a key says, not by how it is escaped', () => {
    expect(sortJsonKeys(String.raw`{"\u0062":1,"a":2}`, 0)).toBe('{"a":2,"b":1}');
  });

  it('finds the end of a string behind any number of backslashes', () => {
    const value = { a: '\\', b: '\\\\"', c: '"', d: '{"x":[1,2]}' };
    expect(minifyJson(JSON.stringify(value, null, 2))).toBe(JSON.stringify(value));
  });

  it('takes nesting and strings of any size', () => {
    const deep = '['.repeat(20_000) + ']'.repeat(20_000);
    expect(minifyJson(deep)).toBe(deep);
    expect(sortJsonKeys(deep, 0)).toBe(deep);
    const long = JSON.stringify('\\"'.repeat(1_500_000));
    expect(minifyJson(long)).toBe(long);
  });
});

describe('the layout', () => {
  const value = {
    list: [1, 'a:b,c', [], {}, [[]], { x: null }],
    empty: {},
    nested: { deeper: { text: 'line\nbreak', yes: true } },
  };
  const compact = JSON.stringify(value);

  it.each([0, 1, 2, 4, 10, 12, '\t'] as const)('is that of JSON.stringify for an indent of %j', (indent) => {
    expect(formatJson(compact, indent)).toBe(JSON.stringify(value, null, indent));
    expect(formatJson(JSON.stringify(value, null, 3), indent)).toBe(JSON.stringify(value, null, indent));
  });

  it.each(['1', '"a"', 'null', '[]', '{}', ' [ ] '])('of %s alone is one line', (input) => {
    expect(formatJson(input)).toBe(input.replaceAll(' ', ''));
  });
});

describe('formatJson', () => {
  it('indents with two spaces by default', () => {
    expect(formatJson('{"a":1}')).toBe('{\n  "a": 1\n}');
  });

  it('honours a custom indent width and tabs', () => {
    expect(formatJson('{"a":1}', 4)).toBe('{\n    "a": 1\n}');
    expect(formatJson('{"a":1}', '\t')).toBe('{\n\t"a": 1\n}');
  });

  it('reports the parser’s own message on invalid input', () => {
    expect(() => formatJson('{')).toThrow(JsonParseError);
    // The position detail from JSON.parse is what makes the error useful.
    expect(() => formatJson('{"a":}')).toThrow(/position|JSON/i);
  });
});

describe('minifyJson', () => {
  it('strips insignificant whitespace', () => {
    expect(minifyJson('{\n  "a": [1, 2]\n}')).toBe('{"a":[1,2]}');
  });

  it('rejects invalid input', () => {
    expect(() => minifyJson('nope')).toThrow(JsonParseError);
  });
});

describe('sortJsonKeys', () => {
  it('sorts keys at every depth', () => {
    expect(sortJsonKeys('{"b":1,"a":{"d":2,"c":3}}', 0)).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('leaves array order alone', () => {
    expect(sortJsonKeys('{"a":[3,1,2]}', 0)).toBe('{"a":[3,1,2]}');
  });

  it('sorts objects inside arrays', () => {
    expect(sortJsonKeys('[{"b":1,"a":2}]', 0)).toBe('[{"a":2,"b":1}]');
  });

  it('passes primitives and null through', () => {
    expect(sortJsonKeys('{"a":null,"b":true,"c":"s","d":1.5}', 0)).toBe(
      '{"a":null,"b":true,"c":"s","d":1.5}'
    );
  });

  it('sorts by code unit, not locale, so every contributor gets the same output', () => {
    // A locale-aware collation would order these differently.
    expect(sortJsonKeys('{"b":1,"B":2,"a":3,"A":4}', 0)).toBe('{"A":4,"B":2,"a":3,"b":1}');
  });

  it('sorts numeric keys as text without reordering array elements', () => {
    expect(sortJsonKeys('[{"2":1,"10":2},3]', 0)).toBe('[{"10":2,"2":1},3]');
  });

  it('rejects invalid input', () => {
    expect(() => sortJsonKeys('{')).toThrow(JsonParseError);
  });
});

describe('validateJson', () => {
  const comments = '// first\n{\n  "a": 1, /* why, "b": */\n  "url": "https://example.com/*x*/", // end\n}\n';

  it('takes comments and last commas for JSON with Comments only', () => {
    expect(() => validateJson(comments, true)).not.toThrow();
    expect(() => validateJson(comments)).toThrow(JsonParseError);
    for (const text of ['[1, 2, ]', '{"a": [1,],}', '[1, // one\r\n]', '[[],]', '/**/ 1 //', '{"a": 1 /* , */, }']) {
      expect(() => validateJson(text, true)).not.toThrow();
      expect(() => validateJson(text)).toThrow(JsonParseError);
    }
  });

  it.each(['[,]', '{,}', '[1,,]', '{"a":,}', '[1 2]', '/* open', '{"a": 1} /', '"// open', '[1], ', ''])(
    'reports %j in both',
    (text) => {
      expect(() => validateJson(text, true)).toThrow(JsonParseError);
      expect(() => validateJson(text)).toThrow(JsonParseError);
    }
  );

  it('keeps the position in the message', () => {
    const message = (run: () => void): string => {
      try {
        run();
      } catch (error) {
        return error instanceof Error ? error.message : '';
      }
      return '';
    };
    const position = (text: string): string | undefined =>
      /position \d+(?: \(line \d+ column \d+\))?/.exec(message(() => validateJson(text, true)))?.[0];
    expect(position('{\n  "a": 1, // one, two\r\n  "b" 2,\n}')).toBeDefined();
    expect(position('{\n  "a": 1, // one, two\r\n  "b" 2,\n}')).toBe(
      position('{\n  "a": 1,            \r\n  "b" 2 \n}')
    );
  });
});

describe('resolveIndent', () => {
  it('maps the fixed choices', () => {
    expect(resolveIndent('2', 8)).toBe(2);
    expect(resolveIndent('4', 8)).toBe(4);
    expect(resolveIndent('tab', 8)).toBe('\t');
  });

  it('follows editor.tabSize', () => {
    expect(resolveIndent('editor', 3)).toBe(3);
  });

  it('falls back to two when editor.tabSize is not a usable width', () => {
    expect(resolveIndent('editor', 0)).toBe(2);
    expect(resolveIndent('editor', -4)).toBe(2);
    expect(resolveIndent('editor', Number.NaN)).toBe(2);
  });

  it('floors a fractional tab size', () => {
    expect(resolveIndent('editor', 2.7)).toBe(2);
  });
});
