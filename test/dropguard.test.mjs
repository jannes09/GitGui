// Run with: npm test
// Files dragged in from outside are refused, so the window never opens them in place of the app (src/dropGuard.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { refuseDroppedFiles } from '../src/dropGuard.ts';

/** A drag event as the browser sends it: `types` lists what is being dragged. */
function drag(type, types) {
  const e = new Event(type, { cancelable: true });
  e.dataTransfer = { types, dropEffect: 'move' };
  return e;
}

test('a file dragged over the window shows "no drop", and dropping it opens nothing', () => {
  const win = new EventTarget();
  refuseDroppedFiles(win);
  const over = drag('dragover', ['Files']);
  win.dispatchEvent(over);
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, 'none');
  const drop = drag('drop', ['Files']);
  win.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
});

test('dragging a branch inside the app is left alone', () => {
  const win = new EventTarget();
  refuseDroppedFiles(win);
  const over = drag('dragover', ['application/x-gitgui-ref', 'text/plain']);
  win.dispatchEvent(over);
  assert.equal(over.defaultPrevented, false);
  assert.equal(over.dataTransfer.dropEffect, 'move');
});

test('a drop target that already accepted the drag keeps its drop effect', () => {
  const win = new EventTarget();
  win.addEventListener('dragover', (e) => e.preventDefault()); // runs first, like a handler in the page
  refuseDroppedFiles(win);
  const over = drag('dragover', ['Files']);
  win.dispatchEvent(over);
  assert.equal(over.dataTransfer.dropEffect, 'move');
});

test('the guard can be removed', () => {
  const win = new EventTarget();
  refuseDroppedFiles(win)();
  const drop = drag('drop', ['Files']);
  win.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, false);
});
