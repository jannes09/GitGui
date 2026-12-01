// Dragging branches between the graph and the sidebar. The branch travels in the drag data under its own type, so
// other drags (repository tabs, files from Explorer) are never taken for one.
import type { DragEvent } from 'react';
import { isSameRef, type DragRef, type DropTarget } from './dropActions';

const MIME = 'application/x-gitgui-ref';
let dragging: DragRef | null = null;

/** Call from onDragStart of a branch pill or sidebar row. */
export function startRefDrag(e: DragEvent, ref: DragRef): void {
  dragging = ref;
  e.stopPropagation();
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(MIME, JSON.stringify(ref));
  e.dataTransfer.setData('text/plain', ref.name);
}

export function endRefDrag(): void {
  dragging = null;
}

/**
 * Whether the drag over this element is a branch that may be dropped on `target`. During dragover the browser
 * only reveals the data's type, so the branch itself comes from what startRefDrag remembered.
 */
export function acceptsRef(e: DragEvent, target: DropTarget): boolean {
  if (!e.dataTransfer.types.includes(MIME)) return false;
  if (dragging && (isSameRef(dragging, target) || (target.kind === 'commit' && dragging.hash === target.hash))) return false;
  return true;
}

/** The branch that was dropped, or null when the drop was something else. */
export function droppedRef(e: DragEvent): DragRef | null {
  try {
    const v = JSON.parse(e.dataTransfer.getData(MIME)) as Partial<DragRef>;
    if ((v.kind === 'branch' || v.kind === 'remote') && typeof v.name === 'string' && typeof v.hash === 'string') {
      return { kind: v.kind, name: v.name, hash: v.hash };
    }
  } catch {
    /* not ours */
  }
  return null;
}
