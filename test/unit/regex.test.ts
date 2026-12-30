import { describe, expect, it } from 'vitest';

import {
  RegexError,
  compileRegex,
  expandReplacement,
  findMatches,
  replaceMatches,
} from '../../src/lib/regex';

describe('compileRegex', () => {
  it('compiles a valid pattern', () => {
    expect(compileRegex('a+', 'gi').flags).toContain('i');
  });

  it('reports the engine’s own message for an invalid pattern', () => {
    expect(() => compileRegex('(', 'g')).toThrow(RegexError);
    expect(() => compileRegex('(', 'g')).toThrow(/group|regular expression/i);
  });

  it('rejects an invalid flag', () => {
    expect(() => compileRegex('a', 'Q')).toThrow(RegexError);
  });
});

describe('findMatches', () => {
  it('collects every match with its offset', () => {
    const { matches, truncated } = findMatches(compileRegex('\\d+', ''), 'a1bb22ccc333', 100);
    expect(truncated).toBe(false);
    expect(matches.map((match) => [match.index, match.text])).toEqual([
      [1, '1'],
      [4, '22'],
      [9, '333'],
    ]);
  });

  it('matches globally even when the pattern has no g flag', () => {
    // A tester showing only the first match would hide most of the answer.
    expect(findMatches(compileRegex('a', ''), 'aaa', 100).matches).toHaveLength(3);
  });

  it('captures numbered and named groups', () => {
    const { matches } = findMatches(
      compileRegex('(?<user>\\w+)@(\\w+)', ''),
      'me@example you@other',
      100
    );
    expect(matches[0]?.captures).toEqual(['me', 'example']);
    expect(matches[0]?.groups).toEqual({ user: 'me' });
  });

  it('reports undefined for a group that did not participate', () => {
    const { matches } = findMatches(compileRegex('(a)|(b)', ''), 'b', 100);
    expect(matches[0]?.captures).toEqual([undefined, 'b']);
  });

  it('leaves groups undefined when the pattern declares none', () => {
    expect(findMatches(compileRegex('a', ''), 'a', 100).matches[0]?.groups).toBeUndefined();
  });

  it('terminates on a zero-length match instead of looping forever', () => {
    const { matches } = findMatches(compileRegex('', ''), 'abc', 100);
    // One empty match at each position, plus one past the end.
    expect(matches).toHaveLength(4);
    expect(matches.every((match) => match.text === '')).toBe(true);
  });

  it('handles a zero-length match anchored per line', () => {
    expect(findMatches(compileRegex('^', 'm'), 'a\nb\nc', 100).matches.map((m) => m.index)).toEqual([
      0, 2, 4,
    ]);
  });

  // What the engine finds is what a search has to find.
  it.each([
    ['x*', 'gu', '😀ab'],
    ['', 'gu', 'a😀b'],
    ['^', 'gmu', '😀\n😀\n'],
    ['\\b', 'gu', '😀a 😀'],
    ['x*', 'gv', '😀'],
    ['x*', 'g', '😀'],
    ['(?=😀)', 'gu', '😀😀'],
  ])('finds what the engine finds for /%s/%s in %j', (pattern, flags, input) => {
    const { matches, truncated } = findMatches(compileRegex(pattern, flags), input, 100);
    expect(matches.map((match) => [match.index, match.text])).toEqual(
      [...input.matchAll(new RegExp(pattern, flags))].map((match) => [match.index, match[0]])
    );
    expect(truncated).toBe(false);
  });

  it('stops at the limit and says so', () => {
    const { matches, truncated } = findMatches(compileRegex('a', ''), 'a'.repeat(50), 10);
    expect(matches).toHaveLength(10);
    expect(truncated).toBe(true);
  });

  it('returns nothing for a pattern that does not match', () => {
    expect(findMatches(compileRegex('z', ''), 'abc', 100)).toEqual({
      matches: [],
      truncated: false,
    });
  });
});

describe('findMatches inside selections', () => {
  const within = (
    pattern: string,
    flags: string,
    input: string,
    spans: [start: number, end: number][],
    limit = 100
  ) => {
    const found = findMatches(
      compileRegex(pattern, flags),
      input,
      limit,
      spans.map(([start, end]) => ({ start, end }))
    );
    return { ...found, at: found.matches.map((match) => [match.index, match.text]) };
  };

  it('counts only what is inside towards the limit', () => {
    const input = `${'a'.repeat(50)}|aaa`;
    expect(within('a', '', input, [[51, 54]], 3)).toMatchObject({
      at: [[51, 'a'], [52, 'a'], [53, 'a']],
      truncated: false,
    });
    expect(within('a', '', input, [[51, 54]], 2).truncated).toBe(true);
  });

  it('starts at the selection, whatever a match before it would have taken', () => {
    expect(within('".*"', '', '"a" "b"', [[4, 7]]).at).toEqual([[4, '"b"']]);
    expect(within('\\w+', '', 'foobar', [[3, 6]]).at).toEqual([[3, 'bar']]);
  });

  it('ends at the selection when a match would run on', () => {
    expect(within('\\w+', '', 'foobar baz', [[0, 3]]).at).toEqual([[0, 'foo']]);
    expect(within('<b>.*</b>', '', '<b>1</b> <b>2</b>', [[0, 8]]).at).toEqual([[0, '<b>1</b>']]);
    expect(within('a+b', '', 'aaab', [[0, 3]]).at).toEqual([]);
  });

  it('still reads the text around a selection', () => {
    const input = 'price: 100 USD\nsize: 100 cm';
    expect(within('(?<=: )\\d+(?= USD)', '', input, [[7, 10]]).at).toEqual([[7, '100']]);
    expect(within('^\\d+', 'm', input, [[7, 10]]).at).toEqual([]);
    expect(within('\\bcat\\b', '', 'concatenate', [[3, 6]]).at).toEqual([]);
  });

  // Selecting whole lines leaves the end of the selection at the start of the next one.
  it('leaves the line after a selection of whole lines alone', () => {
    expect(within('^', 'm', 'a\nb\nc', [[0, 4]]).at).toEqual([[0, ''], [2, '']]);
    expect(within('$', 'm', 'a\nb\n\nc', [[0, 4]]).at).toEqual([[1, ''], [3, '']]);
    expect(within('^.*\\n', 'm', 'a\nb\nc', [[0, 4]]).at).toEqual([[0, 'a\n'], [2, 'b\n']]);
  });

  // Each of them would read the text to its end if it searched on its own.
  it('takes about as long for many selections as for one', () => {
    const input = 'ab '.repeat(100_000);
    const spans = Array.from({ length: 20_000 }, (_, index) => [index * 3, index * 3 + 2] as [number, number]);
    const started = performance.now();
    expect(within('x', '', input, spans).at).toEqual([]);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it('finds an empty match at the end of a selection inside a line', () => {
    expect(within('$', 'm', 'a b\nc', [[2, 3]]).at).toEqual([[3, '']]);
  });

  it('reads several selections in the order of the text, and a place they share once', () => {
    expect(within('\\w', '', 'ab cd ef', [[6, 8], [0, 2]]).at).toEqual([
      [0, 'a'], [1, 'b'], [6, 'e'], [7, 'f'],
    ]);
    expect(within('x*', '', 'abcd', [[0, 2], [2, 4]]).at.map(([index]) => index)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('expandReplacement', () => {
  const match = findMatches(compileRegex('(?<first>\\w+) (\\w+)', ''), 'hello world', 1).matches[0];

  it('expands the whole match and numbered groups', () => {
    expect(expandReplacement('$&!', match!)).toBe('hello world!');
    expect(expandReplacement('$2 $1', match!)).toBe('world hello');
  });

  it('expands named groups', () => {
    expect(expandReplacement('<$<first>>', match!)).toBe('<hello>');
  });

  it('emits a literal dollar for $$', () => {
    expect(expandReplacement('$$1', match!)).toBe('$1');
  });

  it('leaves an out-of-range group reference as written', () => {
    expect(expandReplacement('$9', match!)).toBe('$9');
    expect(expandReplacement('$0', match!)).toBe('$0');
  });

  it('substitutes an empty string for a declared group that did not participate', () => {
    const optional = findMatches(compileRegex('a(b)?', ''), 'a', 1).matches[0];
    expect(expandReplacement('[$1]', optional!)).toBe('[]');
  });

  it('substitutes an empty string for an unknown named group', () => {
    expect(expandReplacement('$<nope>', match!)).toBe('');
  });

  it.each([
    '$1', '$01', '$10', '$11', '$12', '$00', '$100', '$1$2', '$$$1', '$', 'a$', '$x', '$-1',
    '$<first>', '$<nope>', '$<constructor>', '$<toString>', '$<>', '$<first', '$<', '$<$1>', '$$<first>',
  ])('expands %s as the engine does', (replacement) => {
    const cases: [pattern: string, input: string][] = [
      ['a', 'a'],
      ['(a)(b)?', 'a'],
      ['(?<first>a)(b)?', 'a'],
      ['(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)', 'abcdefghijk'],
    ];
    for (const [pattern, input] of cases) {
      const found = findMatches(compileRegex(pattern, ''), input, 1).matches[0]!;
      expect([pattern, expandReplacement(replacement, found)]).toEqual([
        pattern,
        input.replace(new RegExp(pattern), replacement),
      ]);
    }
  });

  it('agrees with String.prototype.replace on the same input', () => {
    const regex = compileRegex('(\\w+)@(\\w+)', 'g');
    const input = 'a@b c@d';
    const replacement = '$2:$1';
    const viaLib = findMatches(regex, input, 100)
      .matches.map((entry) => expandReplacement(replacement, entry))
      .join(' ');
    expect(viaLib).toBe(input.replace(regex, replacement));
  });
});

describe('replaceMatches', () => {
  it('replaces every match', () => {
    expect(replaceMatches(compileRegex('a', ''), 'banana', 'o')).toBe('bonono');
  });

  it('expands group references', () => {
    expect(replaceMatches(compileRegex('(\\w+)@(\\w+)', ''), 'me@here', '$2/$1')).toBe('here/me');
  });

  it('leaves input unchanged when nothing matches', () => {
    expect(replaceMatches(compileRegex('z', ''), 'abc', 'x')).toBe('abc');
  });
});
