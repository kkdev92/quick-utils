import { describe, expect, it } from 'vitest';

import { namesCarriageReturn, withLineFeeds } from '../../src/lib/lineBreaks';

describe('withLineFeeds', () => {
  it('leaves a text without carriage returns as it is', () => {
    const { text, toOriginal, fromOriginal } = withLineFeeds('a\nb');
    expect(text).toBe('a\nb');
    expect([0, 1, 2, 3].map(toOriginal)).toEqual([0, 1, 2, 3]);
    expect([0, 1, 2, 3].map(fromOriginal)).toEqual([0, 1, 2, 3]);
  });

  it('maps every offset back to the document, a line break as one place', () => {
    const original = 'a\r\n\r\nb\r\n';
    const { text, toOriginal, fromOriginal } = withLineFeeds(original);
    expect(text).toBe('a\n\nb\n');
    // a, the two line breaks, b, the last line break and the end.
    expect([0, 1, 2, 3, 4, 5].map(toOriginal)).toEqual([0, 1, 3, 5, 6, 8]);
    expect([0, 1, 3, 5, 6, 8].map(fromOriginal)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('gives back the same text for every span', () => {
    const original = 'one\r\ntwo 😀\r\n\r\n三\nfour\r\n';
    const { text, toOriginal } = withLineFeeds(original);
    for (let start = 0; start <= text.length; start++) {
      for (let end = start; end <= text.length; end++) {
        const span = original.slice(toOriginal(start), toOriginal(end));
        expect(span.replaceAll('\r\n', '\n')).toBe(text.slice(start, end));
      }
    }
  });

  it('keeps a carriage return that has no line feed after it', () => {
    expect(withLineFeeds('a\rb\r').text).toBe('a\rb\r');
  });
});

describe('namesCarriageReturn', () => {
  it.each(['\\r\\n', '[\\r\\n]+', 'a\\r?', '\\x0d', '\\u000D', '\\u{d}', '\\cM', '\\\\\\r'])(
    'sees it in %s',
    (pattern) => {
      expect(namesCarriageReturn(pattern)).toBe(true);
    }
  );

  // A backslash that is escaped is a backslash, as in the path of a file.
  it.each(['\\n', '^$', 'r', 'C:\\\\repo', '\\\\r', '\\x0a', '\\cJ', '\\'])(
    'does not see it in %s',
    (pattern) => {
      expect(namesCarriageReturn(pattern)).toBe(false);
    }
  );
});
