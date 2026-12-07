/**
 * Files dragged in from outside the app (Explorer, a browser) are refused everywhere in the window. Left alone, the
 * window would open a dropped file in place of the app; the main process refuses that navigation as well
 * (electron/trust.cjs), and this also shows the "no drop" cursor rather than looking as if the drop will work.
 * A drag that something in the page already accepted (it called preventDefault) is left alone.
 * Returns the function that removes the guard.
 */
export function refuseDroppedFiles(target: EventTarget): () => void {
  const carriesFiles = (e: Event) => !!(e as DragEvent).dataTransfer?.types?.includes('Files');
  const over = (e: Event) => {
    if (e.defaultPrevented || !carriesFiles(e)) return;
    e.preventDefault(); // cancelling dragover with dropEffect "none" means no drop at all
    (e as DragEvent).dataTransfer!.dropEffect = 'none';
  };
  const drop = (e: Event) => {
    if (carriesFiles(e)) e.preventDefault(); // never let the window open the file
  };
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  return () => {
    target.removeEventListener('dragover', over);
    target.removeEventListener('drop', drop);
  };
}
