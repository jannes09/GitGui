import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../api';
import { Icon } from '../icons';
import { MAX_MATCHES, selectionQuery, stepMatch } from '../textFind';
import { paint, rangesOf, reveal } from '../textHighlight';
import type { DiffTarget } from '../types';
import { wordDiff, type Seg } from '../wordDiff';

interface Line {
  type: 'ctx' | 'add' | 'del' | 'meta';
  text: string;
  oldNo?: number;
  newNo?: number;
  /** word-level breakdown of a modified line; absent when the whole line differs */
  segs?: Seg[];
}
interface Hunk {
  header: string;
  raw: string[];
  lines: Line[];
}
interface ParsedDiff {
  head: string[];
  hunks: Hunk[];
}

function parseDiff(text: string): ParsedDiff {
  const rows = text.split('\n');
  if (rows[rows.length - 1] === '') rows.pop();
  const head: string[] = [];
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let o = 0;
  let n = 0;
  for (const row of rows) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (m) {
      cur = { header: row, raw: [row], lines: [] };
      hunks.push(cur);
      o = Number(m[1]);
      n = Number(m[2]);
      continue;
    }
    if (!cur) {
      head.push(row);
      continue;
    }
    cur.raw.push(row);
    const ch = row[0];
    const body = row.slice(1).replace(/\r$/, '');
    if (ch === '+') cur.lines.push({ type: 'add', text: body, newNo: n++ });
    else if (ch === '-') cur.lines.push({ type: 'del', text: body, oldNo: o++ });
    else if (ch === '\\') cur.lines.push({ type: 'meta', text: row });
    else cur.lines.push({ type: 'ctx', text: body, oldNo: o++, newNo: n++ });
  }
  hunks.forEach(markWordChanges);
  return { head, hunks };
}

/** Pairs each run of removed lines with the added lines that follow it and diffs them word by word. */
function markWordChanges(h: Hunk) {
  const lines = h.lines;
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== 'del') {
      i++;
      continue;
    }
    const delStart = i;
    while (i < lines.length && lines[i].type === 'del') i++;
    const addStart = i;
    while (i < lines.length && lines[i].type === 'add') i++;
    const pairs = Math.min(addStart - delStart, i - addStart);
    for (let k = 0; k < pairs; k++) {
      const d = lines[delStart + k];
      const a = lines[addStart + k];
      const w = wordDiff(d.text, a.text);
      if (w) {
        d.segs = w.a;
        a.segs = w.b;
      }
    }
  }
}

function LineText({ line }: { line: Line }) {
  if (!line.segs) return <>{line.text}</>;
  return (
    <>
      {line.segs.map((s, i) => (s.changed ? <span key={i} className="w">{s.text}</span> : <span key={i}>{s.text}</span>))}
    </>
  );
}

interface Props {
  repo: string;
  target: DiffTarget;
  onClose: () => void;
  onChanged: () => void;
  onError: (msg: string) => void;
}

export function DiffView({ repo, target, onClose, onChanged, onError }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setText(await call<string>('diff', { repo, file: target.path, staged: target.staged, untracked: target.untracked, hash: target.hash }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [repo, target]);

  useEffect(() => {
    setText(null);
    void load();
  }, [load]);

  const parsed = text ? parseDiff(text) : null;
  const canStageHunks = !target.hash && !target.untracked;
  const body = useRef<HTMLDivElement>(null);

  /* ---------- other places the selected text appears ---------- */

  // Select a word (double-click) or any text on one line and every other place it appears in this diff is marked,
  // exactly as typed (case matters). Recomputed shortly after the selection stops changing.
  const [occurrences, setOccurrences] = useState<{ text: string; count: number } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const update = () => {
      const root = body.current;
      const sel = window.getSelection();
      const inside = !!root && !!sel && sel.rangeCount > 0 && root.contains(sel.anchorNode) && root.contains(sel.focusNode);
      const q = inside ? selectionQuery(sel.toString()) : null;
      const ranges = q && root ? rangesOf(root, q, true) : [];
      paint('gg-occurrence', ranges);
      setOccurrences(q && ranges.length > 1 ? { text: q, count: ranges.length } : null);
    };
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      document.removeEventListener('selectionchange', onChange);
      window.clearTimeout(timer);
      paint('gg-occurrence', []);
    };
  }, []);
  useEffect(() => {
    // a reloaded diff is new text: the old marks would point at text that is gone
    paint('gg-occurrence', []);
    setOccurrences(null);
  }, [text]);

  /* ---------- find in this file ---------- */

  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [found, setFound] = useState({ count: 0, index: -1 });
  const matches = useRef<Range[]>([]);
  const findInput = useRef<HTMLInputElement>(null);

  // Opening it with text selected in the diff searches for that text, as in most editors.
  const openFind = useCallback(() => {
    const root = body.current;
    const sel = window.getSelection();
    const picked = root && sel && sel.rangeCount > 0 && root.contains(sel.anchorNode) ? selectionQuery(sel.toString()) : null;
    if (picked) setQuery(picked);
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  }, []);
  const step = (dir: 1 | -1) => setFound((f) => ({ ...f, index: stepMatch(f.index, f.count, dir) }));

  // Every match is marked; the first one shown is the first at or below the top of the view, so typing does not jump
  // back to the start of a long diff.
  useEffect(() => {
    const root = body.current;
    const ranges = findOpen && query && root ? rangesOf(root, query, caseSensitive) : [];
    matches.current = ranges;
    paint('gg-find', ranges, 1);
    let first = ranges.length ? 0 : -1;
    if (root && ranges.length) {
      const top = root.getBoundingClientRect().top;
      const i = ranges.findIndex((r) => r.getBoundingClientRect().bottom >= top);
      if (i > 0) first = i;
    }
    setFound({ count: ranges.length, index: first });
  }, [findOpen, query, caseSensitive, text]);

  useEffect(() => {
    const r = matches.current[found.index];
    paint('gg-find-current', r ? [r] : [], 2);
    if (r && body.current) reveal(body.current, r);
  }, [found]);

  useEffect(
    () => () => {
      paint('gg-find', []);
      paint('gg-find-current', []);
    },
    [],
  );

  // Ctrl+F opens the find box (or selects its text again), F3 / Shift+F3 step, Esc closes it. Listening in the capture
  // phase lets Esc close the find box first; the next Esc closes the diff as before.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openFind();
      } else if (e.key === 'F3' && findOpen) {
        e.preventDefault();
        setFound((f) => ({ ...f, index: stepMatch(f.index, f.count, e.shiftKey ? -1 : 1) }));
      } else if (e.key === 'Escape' && findOpen) {
        e.preventDefault();
        e.stopPropagation();
        setFindOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [findOpen, openFind]);

  const applyHunk = async (h: Hunk) => {
    if (!parsed) return;
    const patch = [...parsed.head, ...h.raw].join('\n') + '\n';
    try {
      await call('applyPatch', { repo, patch, reverse: !!target.staged });
      onChanged();
      await load();
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const empty = text !== null && !error && (!parsed || parsed.hunks.length === 0);

  return (
    <div className="diff">
      <div className="diff-head">
        <span className="diff-path">{target.path}</span>
        {occurrences && (
          <span className="diff-occ" title={`The selected text “${occurrences.text}” appears ${occurrences.count} times in this diff`}>
            {occurrences.count}
            {occurrences.count >= MAX_MATCHES ? '+' : ''} matches
          </span>
        )}
        <span className="diff-tag">{target.hash ? 'Commit' : target.staged ? 'Staged' : target.untracked ? 'New file' : 'Unstaged'}</span>
        {findOpen ? (
          <div className="diff-find" role="search">
            <Icon name="search" size={13} />
            <input
              ref={findInput}
              value={query}
              placeholder="Find in file"
              aria-label="Find in this file"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              }}
            />
            <span className="df-count">
              {!query ? '' : found.count === 0 ? 'No results' : `${found.index + 1} of ${found.count}${found.count >= MAX_MATCHES ? '+' : ''}`}
            </span>
            <button
              className={'icon-btn df-case' + (caseSensitive ? ' on' : '')}
              aria-pressed={caseSensitive}
              title="Match case"
              onClick={() => setCaseSensitive((v) => !v)}
            >
              Aa
            </button>
            <button className="icon-btn" disabled={found.count === 0} title="Previous match (Shift+Enter)" aria-label="Previous match" onClick={() => step(-1)}>
              <Icon name="up" size={14} />
            </button>
            <button className="icon-btn" disabled={found.count === 0} title="Next match (Enter)" aria-label="Next match" onClick={() => step(1)}>
              <Icon name="down" size={14} />
            </button>
            <button className="icon-btn" title="Close (Esc)" aria-label="Close find" onClick={() => setFindOpen(false)}>
              <Icon name="close" size={13} />
            </button>
          </div>
        ) : (
          <button className="icon-btn" onClick={openFind} title="Find in this file (Ctrl+F)" aria-label="Find in this file">
            <Icon name="search" size={15} />
          </button>
        )}
        <button className="icon-btn" onClick={onClose} title="Back to the graph (Esc)" aria-label="Back to the graph">
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="diff-body" ref={body}>
        {error && <div className="diff-msg error">{error}</div>}
        {!error && text === null && <div className="diff-msg">Loading…</div>}
        {empty && <div className="diff-msg">{text && text.trim() && !text.startsWith('diff') ? text : 'No textual changes to show.'}</div>}        {parsed?.hunks.map((h, hi) => (
          <div className="hunk" key={hi}>
            <div className="hunk-head">
              <span>{h.header}</span>
              {canStageHunks && (
                <button className="btn small" onClick={() => applyHunk(h)}>
                  {target.staged ? 'Unstage hunk' : 'Stage hunk'}
                </button>
              )}
            </div>
            {h.lines.map((l, li) => (
              <div className={'dl ' + l.type} key={li}>
                <span className="ln">{l.oldNo ?? ''}</span>
                <span className="ln">{l.newNo ?? ''}</span>
                <span className="sign">{l.type === 'add' ? '+' : l.type === 'del' ? '-' : ''}</span>
                <span className="code"><LineText line={l} /></span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
