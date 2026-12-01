// What dropping a dragged branch onto another branch or a commit offers. Pure, so it can be tested
// (test/dropactions.test.mjs); App.tsx runs the chosen action.

/** What is being dragged: a local branch, or a remote branch (`origin/name`). */
export interface DragRef {
  kind: 'branch' | 'remote';
  name: string;
  hash: string;
}

/** Where it was dropped: on a branch (a graph pill or a sidebar row), or on a commit row. */
export type DropTarget = DragRef | { kind: 'commit'; hash: string };

export type DropAction =
  | { type: 'merge'; source: string; into: string }
  | { type: 'rebase'; branch: string; onto: string }
  | { type: 'fastForward'; branch: string; to: string }
  /** no mode: move a branch that is not checked out; a mode: reset the checked-out branch */
  | { type: 'reset'; branch: string; hash: string; mode?: 'soft' | 'mixed' | 'hard' };

export interface DropChoice {
  action: DropAction;
  label: string;
  /** why it is greyed out, shown as its tooltip */
  disabled?: string;
  danger?: boolean;
}

/** How the dragged commit (a) and the target commit (b) relate: whether each is in the other's history. */
export interface Relation {
  aInB: boolean;
  bInA: boolean;
}

export interface DropMenu {
  choices: DropChoice[];
  /** said instead of a menu when there is nothing to offer (absent when the drop was clearly an accident) */
  note?: string;
}

/** Same as the target? Then the drop is ignored without a word. */
export function isSameRef(src: DragRef, target: DropTarget): boolean {
  return target.kind !== 'commit' && target.kind === src.kind && target.name === src.name;
}

/**
 * The menu for dropping `src` onto `target` (GitKraken style): merge the dragged branch into the target, rebase the
 * dragged branch onto the target, or fast-forward the target to the dragged branch. Dropped on a commit with no
 * branch: rebase the dragged branch onto it, or reset it there. `current` is the checked-out branch.
 */
export function dropMenu(src: DragRef, target: DropTarget, current: string | null, rel: Relation): DropMenu {
  if (isSameRef(src, target)) return { choices: [] };
  const s = src.name;
  const same = rel.aInB && rel.bInA;

  if (target.kind === 'commit') {
    if (same) return { choices: [] }; // dropped on its own commit
    if (src.kind !== 'branch') return { choices: [], note: 'Drag a local branch onto a commit to rebase it or reset it there.' };
    const short = target.hash.slice(0, 7);
    const choices: DropChoice[] = [
      {
        action: { type: 'rebase', branch: s, onto: target.hash },
        label: `Rebase ${s} onto ${short}`,
        disabled: rel.bInA ? `${s} already contains this commit` : undefined,
      },
    ];
    if (s === current) {
      for (const mode of ['soft', 'mixed', 'hard'] as const) {
        choices.push({
          action: { type: 'reset', branch: s, hash: target.hash, mode },
          label: `Reset ${s} to ${short} (${mode})${mode === 'hard' ? '…' : ''}`,
          danger: mode === 'hard',
        });
      }
    } else {
      choices.push({ action: { type: 'reset', branch: s, hash: target.hash }, label: `Reset ${s} to ${short}` });
    }
    return { choices };
  }

  const t = target.name;
  if (same) return { choices: [], note: `${s} and ${t} are on the same commit: there is nothing to merge or rebase.` };
  const choices: DropChoice[] = [];
  if (target.kind === 'branch') {
    choices.push({
      action: { type: 'merge', source: s, into: t },
      label: `Merge ${s} into ${t}`,
      disabled: rel.aInB ? `${t} already has every commit of ${s}` : undefined,
    });
  }
  if (src.kind === 'branch') {
    choices.push({
      action: { type: 'rebase', branch: s, onto: t },
      label: `Rebase ${s} onto ${t}`,
      disabled: rel.bInA ? `${s} already has every commit of ${t}` : undefined,
    });
  }
  // the target can simply move up to the dragged branch: no merge commit, nothing rewritten
  if (target.kind === 'branch' && rel.bInA) {
    choices.push({ action: { type: 'fastForward', branch: t, to: s }, label: `Fast-forward ${t} to ${s}` });
  }
  if (choices.length === 0) return { choices, note: 'Drop onto a local branch to merge into it, or drag a local branch to rebase it.' };
  return { choices };
}
