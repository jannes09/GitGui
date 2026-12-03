import { useEffect, useMemo, useState } from 'react';
import { acceptsRef, droppedRef, endRefDrag, startRefDrag } from '../dragRefs';
import type { DragRef, DropTarget } from '../dropActions';
import { Icon, type IconName } from '../icons';
import type { PullRequest, RefsData } from '../types';
import { parseTrack } from '../util';

/** "#12" next to a branch that has an open pull request; clicking it opens the pull request. */
function PrBadge({ pr, onOpen }: { pr: PullRequest; onOpen: (pr: PullRequest) => void }) {
  return (
    <span
      className={'sb-pr' + (pr.draft ? ' draft' : '')}
      role="link"
      title={`Open pull request #${pr.number}${pr.draft ? ' (draft)' : ''}: ${pr.title}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(pr);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Icon name="pr" size={11} />#{pr.number}
    </span>
  );
}

export type SidebarItem =
  | { kind: 'branch'; name: string; hash: string }
  | { kind: 'remote'; name: string; hash: string }
  | { kind: 'tag'; name: string; hash: string }
  | { kind: 'stash'; ref: string; hash: string };

interface Props {
  refs: RefsData | null;
  /** open pull requests by branch (local name, or `origin/name`) */
  prs: Record<string, PullRequest>;
  onOpenPr: (pr: PullRequest) => void;
  onFocus: (item: SidebarItem) => void;
  onActivate: (item: SidebarItem) => void;
  onContext: (e: React.MouseEvent, item: SidebarItem) => void;
  /** a dragged branch (from here or from the graph) was dropped on a local or remote branch */
  onDropRef: (e: React.DragEvent, src: DragRef, target: DropTarget) => void;
  /** folded into a thin strip, so the graph gets the room */
  collapsed: boolean;
  onToggle: () => void;
}

/** Drag and drop handlers for a branch row: it can be dragged, and a branch can be dropped on it. */
function dragProps(ref: DragRef, over: boolean, setOver: (key: string | null) => void, onDropRef: Props['onDropRef']) {
  const key = ref.kind + ':' + ref.name;
  return {
    draggable: true,
    'data-drop': over ? 'on' : undefined,
    onDragStart: (e: React.DragEvent) => startRefDrag(e, ref),
    onDragEnd: () => {
      endRefDrag();
      setOver(null);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!acceptsRef(e, ref)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(key);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
    },
    onDrop: (e: React.DragEvent) => {
      const src = acceptsRef(e, ref) ? droppedRef(e) : null;
      setOver(null);
      if (!src) return;
      e.preventDefault();
      onDropRef(e, src, ref);
    },
  };
}

type SectionKey = 'local' | 'remote' | 'stashes' | 'tags';

function Section({
  title,
  icon,
  count,
  children,
  open,
  onToggle,
}: {
  title: string;
  icon: IconName;
  count: number;
  children: React.ReactNode;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="sb-section">
      <button className="sb-title" aria-expanded={open} onClick={onToggle}>
        <Icon name={open ? 'down' : 'right'} size={13} />
        <Icon name={icon} size={14} />
        <span>{title}</span>
        <span className="sb-count">{count}</span>
      </button>
      {open && <div className="sb-items">{children}</div>}
    </div>
  );
}

export function Sidebar({ refs, prs, onOpenPr, onFocus, onActivate, onContext, onDropRef, collapsed, onToggle }: Props) {
  const [filter, setFilter] = useState('');
  // Sections the user opened or closed; the others keep their default (stashes open only when there are any, tags
  // closed). Kept here rather than in each section, so it survives folding the panel.
  const [opened, setOpened] = useState<Partial<Record<SectionKey, boolean>>>({});
  const isOpen = (key: SectionKey) => opened[key] ?? (key === 'tags' ? false : key === 'stashes' ? (refs?.stashes.length ?? 0) > 0 : true);
  const toggleSection = (key: SectionKey) => setOpened((o) => ({ ...o, [key]: !isOpen(key) }));
  // An icon in the folded strip opens the panel on just that section.
  const showOnly = (key: SectionKey) => {
    setOpened({ local: key === 'local', remote: key === 'remote', stashes: key === 'stashes', tags: key === 'tags' });
    onToggle();
  };
  // the branch row a dragged branch is over ("branch:name" / "remote:origin/name")
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {
    const clear = () => setOver(null);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);
  const f = filter.trim().toLowerCase();
  const match = (s: string) => !f || s.toLowerCase().includes(f);

  const remoteGroups = useMemo(() => {
    const groups = new Map<string, { name: string; hash: string }[]>();
    for (const r of refs?.remoteBranches ?? []) {
      if (!match(r.name)) continue;
      const list = groups.get(r.remote) ?? [];
      list.push({ name: r.name, hash: r.hash });
      groups.set(r.remote, list);
    }
    return groups;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, f]);

  // Folded: a strip with the button that opens the panel again, and one per section that opens it on just that
  // section; its tooltip says how many there are.
  if (collapsed) {
    const sections = refs
      ? ([
          ['local', 'monitor', 'Local branches', refs.branches.length],
          ['remote', 'cloud', 'Remote branches', refs.remoteBranches.length],
          ['stashes', 'stash', 'Stashes', refs.stashes.length],
          ['tags', 'tag', 'Tags', refs.tags.length],
        ] as const)
      : [];
    return (
      <aside className="sidebar collapsed" aria-label="Branch panel (hidden)">
        <button className="icon-btn sb-toggle" title="Show the branch panel (Ctrl+B)" aria-label="Show the branch panel" onClick={onToggle}>
          <Icon name="panel" size={16} />
        </button>
        {sections.map(([key, icon, label, n]) => (
          <button
            key={key}
            className="icon-btn"
            title={`${label}: ${n}\nClick to show the branch panel with only this section open`}
            aria-label={`Show the branch panel: ${label}`}
            onClick={() => showOnly(key)}
          >
            <Icon name={icon} size={15} />
          </button>
        ))}
      </aside>
    );
  }

  if (!refs) return <aside className="sidebar" />;

  const branches = refs.branches.filter((b) => match(b.name));
  const tags = refs.tags.filter((t) => match(t.name));
  const stashes = refs.stashes.filter((s) => match(s.message));
  const remoteCount = [...remoteGroups.values()].reduce((n, l) => n + l.length, 0);

  return (
    <aside className="sidebar">
      <div className="sb-top">
        <div className="sb-filter">
          <Icon name="search" size={13} />
          <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <button className="icon-btn sb-toggle" title="Hide the branch panel (Ctrl+B)" aria-label="Hide the branch panel" onClick={onToggle}>
          <Icon name="panel" size={16} />
        </button>
      </div>
      <div className="sb-scroll">
        <Section title="LOCAL" icon="monitor" count={branches.length} open={isOpen('local')} onToggle={() => toggleSection('local')}>
          {branches.map((b) => {
            const { ahead, behind } = parseTrack(b.track);
            const item: SidebarItem = { kind: 'branch', name: b.name, hash: b.hash };
            const ref: DragRef = { kind: 'branch', name: b.name, hash: b.hash };
            return (
              <div
                key={b.name}
                className={'sb-item' + (b.current ? ' current' : '')}
                onClick={() => onFocus(item)}
                onDoubleClick={() => onActivate(item)}
                onContextMenu={(e) => onContext(e, item)}
                title={(b.upstream ? `${b.name} → ${b.upstream}` : b.name) + '\nDrag onto another branch or a commit to merge, rebase or reset'}
                {...dragProps(ref, over === 'branch:' + b.name, setOver, onDropRef)}
              >
                {b.current ? <Icon name="check" size={13} /> : <span className="sb-gap" />}
                <span className="sb-name">{b.name}</span>
                {prs[b.name] && <PrBadge pr={prs[b.name]} onOpen={onOpenPr} />}
                {behind > 0 && <span className="sb-ab">↓{behind}</span>}
                {ahead > 0 && <span className="sb-ab">↑{ahead}</span>}
              </div>
            );
          })}
        </Section>

        <Section title="REMOTE" icon="cloud" count={remoteCount} open={isOpen('remote')} onToggle={() => toggleSection('remote')}>
          {[...remoteGroups.entries()].map(([remote, list]) => (
            <div key={remote}>
              <div className="sb-group">{remote}</div>
              {list.map((r) => {
                const item: SidebarItem = { kind: 'remote', name: r.name, hash: r.hash };
                const ref: DragRef = { kind: 'remote', name: r.name, hash: r.hash };
                return (
                  <div
                    key={r.name}
                    className="sb-item nested"
                    onClick={() => onFocus(item)}
                    onDoubleClick={() => onActivate(item)}
                    onContextMenu={(e) => onContext(e, item)}
                    {...dragProps(ref, over === 'remote:' + r.name, setOver, onDropRef)}
                  >
                    <span className="sb-name">{r.name.slice(remote.length + 1)}</span>
                    {prs[r.name] && <PrBadge pr={prs[r.name]} onOpen={onOpenPr} />}
                  </div>
                );
              })}
            </div>
          ))}
        </Section>

        <Section title="STASHES" icon="stash" count={stashes.length} open={isOpen('stashes')} onToggle={() => toggleSection('stashes')}>
          {stashes.map((s) => {
            const item: SidebarItem = { kind: 'stash', ref: s.ref, hash: s.hash };
            return (
              <div key={s.ref} className="sb-item" onClick={() => onFocus(item)} onContextMenu={(e) => onContext(e, item)}>
                <span className="sb-gap" />
                <span className="sb-name">{s.message}</span>
              </div>
            );
          })}
        </Section>

        <Section title="TAGS" icon="tag" count={tags.length} open={isOpen('tags')} onToggle={() => toggleSection('tags')}>
          {tags.map((t) => {
            const item: SidebarItem = { kind: 'tag', name: t.name, hash: t.hash };
            return (
              <div key={t.name} className="sb-item" onClick={() => onFocus(item)} onContextMenu={(e) => onContext(e, item)}>
                <span className="sb-gap" />
                <span className="sb-name">{t.name}</span>
              </div>
            );
          })}
        </Section>
      </div>
    </aside>
  );
}
