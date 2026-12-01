// Run with: npm test
// The tab bar and toolbar are window drag areas in Electron (-webkit-app-region: drag). Anything that can open on top of
// them (menus, dialogs) must opt out, or Electron gives its clicks to the drag area: the first item of the tab bar's
// "+" menu could not be clicked because of this.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync('src/styles.css', 'utf8');

/** the classes that a rule with this app-region value names */
function classesWith(value) {
  const out = new Set();
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!new RegExp(`-webkit-app-region:\\s*${value}`).test(body)) continue;
    for (const m of selector.matchAll(/\.([\w-]+)/g)) out.add(m[1]);
  }
  return out;
}

test('menus and dialogs are not swallowed by the window drag areas', () => {
  assert.ok(classesWith('drag').size > 0, 'expected the tab bar / toolbar to be drag areas');
  const noDrag = classesWith('no-drag');
  for (const cls of ['ctx-menu', 'modal-backdrop']) assert.ok(noDrag.has(cls), `.${cls} needs -webkit-app-region: no-drag`);
});
