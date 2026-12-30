/**
 * Line breaks, as a pattern should see them.
 *
 * To a JavaScript pattern a `\r\n` is two characters and two line ends, so `^`
 * and `$` also match between them: prefixing the lines of a Windows file would
 * mark every line twice. The editor's own Find searches the text with `\n` for
 * every line break and maps what it finds back to the document, and so does
 * this.
 */

/** A text with `\n` for every `\r\n`, and the way between it and the original. */
export interface LineFeedText {
  readonly text: string;
  /** Where a place in {@link text} is in the original. The start of a line break is the `\r`. */
  toOriginal(this: void, offset: number): number;
  /** Where a place in the original is in {@link text}. */
  fromOriginal(this: void, offset: number): number;
}

/** Rewrites every `\r\n` as `\n`. A `\r` on its own is not a line break of a document, and stays. */
export function withLineFeeds(original: string): LineFeedText {
  // Where each `\r` that is left out was, in the original.
  const dropped: number[] = [];
  const text = original.replace(/\r\n/g, (_pair, at: number) => {
    dropped.push(at);
    return '\n';
  });

  /** How many entries come before the first one that `reached` accepts. They are in order. */
  const count = (reached: (index: number) => boolean): number => {
    let low = 0;
    let high = dropped.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (reached(middle)) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    return low;
  };

  return {
    text,
    // The line feed of the entry at `index` is at `dropped[index] - index` in the new text.
    toOriginal: (offset) => offset + count((index) => (dropped[index] as number) - index >= offset),
    fromOriginal: (offset) => offset - count((index) => (dropped[index] as number) >= offset),
  };
}

/**
 * What to run a pattern against: the text with `\n` for every line break, or
 * the text as it is when the pattern asks for the `\r`.
 */
export function searchText(pattern: string, original: string): LineFeedText {
  if (!namesCarriageReturn(pattern)) {
    return withLineFeeds(original);
  }
  const same = (offset: number): number => offset;
  return { text: original, toOriginal: same, fromOriginal: same };
}

/**
 * True when a pattern spells out `\r`. Whoever writes `\r\n` means the
 * characters of the file, so such a pattern has to see them.
 */
export function namesCarriageReturn(pattern: string): boolean {
  // Every escape is taken whole, so that the `r` after an escaped backslash is a letter.
  for (const [, name] of pattern.matchAll(/\\(x0[dD]|u000[dD]|u\{0*[dD]\}|c[mM]|[^])/g)) {
    if (name === 'r' || (name !== undefined && name.length > 1)) {
      return true;
    }
  }
  return false;
}
