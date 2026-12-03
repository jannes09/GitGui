// Paints matches in the diff view with the CSS Custom Highlight API (styled by ::highlight(...) in styles.css). The
// text is marked without changing the page, so the user's selection survives and nothing has to re-render.
// Electron's Chromium supports it; where it is missing nothing is painted, but counting and stepping still work.
import { findAll, locate, MAX_MATCHES } from './textFind';

/** gg-occurrence: other places the selected text appears; gg-find: matches of the find box; gg-find-current: the one shown. */
export type HighlightName = 'gg-occurrence' | 'gg-find' | 'gg-find-current';

function registry(): HighlightRegistry | null {
  return typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null;
}

/** Shows `ranges` under `name`, replacing what it showed before (none: removes it). Higher priority paints on top. */
export function paint(name: HighlightName, ranges: Range[], priority = 0): void {
  const reg = registry();
  if (!reg) return;
  if (ranges.length === 0) {
    reg.delete(name);
    return;
  }
  const h = new Highlight(...ranges);
  h.priority = priority;
  reg.set(name, h);
}

/** Every match of `query` in the code under `root`, as DOM ranges. Each `.code` cell is one line, searched on its own. */
export function rangesOf(root: HTMLElement, query: string, caseSensitive: boolean): Range[] {
  const out: Range[] = [];
  const quick = caseSensitive ? query : query.toLowerCase();
  for (const cell of root.querySelectorAll<HTMLElement>('.code')) {
    const all = cell.textContent ?? '';
    if (!(caseSensitive ? all : all.toLowerCase()).includes(quick)) continue; // most lines: no match, no work
    // word changes are separate spans, so a line is several text nodes and a match can run across them
    const nodes: Text[] = [];
    const starts: number[] = [];
    let text = '';
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push(n as Text);
      starts.push(text.length);
      text += (n as Text).data;
    }
    for (const [s, e] of findAll(text, query, caseSensitive, MAX_MATCHES - out.length)) {
      const [sn, so] = locate(starts, s, false);
      const [en, eo] = locate(starts, e, true);
      const r = document.createRange();
      r.setStart(nodes[sn], so);
      r.setEnd(nodes[en], eo);
      out.push(r);
    }
    if (out.length >= MAX_MATCHES) break;
  }
  return out;
}

/** Scrolls `root` just enough to bring `range` into view, vertically and (for long lines) sideways. */
export function reveal(root: HTMLElement, range: Range): void {
  const r = range.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const margin = 24;
  if (r.top < box.top + margin || r.bottom > box.bottom - margin) root.scrollTop += r.top - box.top - box.height / 3;
  if (r.left < box.left + margin || r.right > box.right - margin) root.scrollLeft += r.left - box.left - box.width / 3;
}
