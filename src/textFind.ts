// Finding text in the diff view: the "find in file" box and the highlighting of every other place the selected text
// appears. Pure, so it can be tested (test/textfind.test.mjs); src/textHighlight.ts paints the matches.

/** How many matches are painted at most, so a one-letter search in a huge diff stays quick. */
export const MAX_MATCHES = 5000;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every place `query` appears in `text`, as [start, end) offsets, left to right and not overlapping. */
export function findAll(text: string, query: string, caseSensitive: boolean, limit = MAX_MATCHES): [number, number][] {
  if (!query || limit <= 0) return [];
  // a regular expression rather than toLowerCase(): lower-casing can change a string's length, which would shift offsets
  const re = new RegExp(escape(query), caseSensitive ? 'g' : 'gi');
  const out: [number, number][] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push([m.index, m.index + m[0].length]);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The selected text to look for elsewhere, or null when the selection is not worth it: empty, only spaces, spanning
 * more than one line, or very long.
 */
export function selectionQuery(selected: string): string | null {
  if (!selected || selected.length > 200 || /[\r\n]/.test(selected) || !selected.trim()) return null;
  return selected;
}

/**
 * A line of the diff is several text nodes (word changes are separate spans). Given where each node starts in the
 * line's text, says which node an offset falls in and where in it. An end offset on a boundary between two nodes
 * stays at the end of the first, so a match never starts or ends in a neighbour it does not touch.
 */
export function locate(starts: number[], pos: number, isEnd: boolean): [node: number, offset: number] {
  let i = 0;
  for (let k = 0; k < starts.length; k++) {
    if (isEnd ? starts[k] < pos : starts[k] <= pos) i = k;
    else break;
  }
  return [i, pos - starts[i]];
}

/** The next match to show after `index` (-1 for none yet) in direction `dir`, wrapping around at either end. */
export function stepMatch(index: number, count: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  if (index < 0) return dir === 1 ? 0 : count - 1;
  return (index + dir + count) % count;
}
