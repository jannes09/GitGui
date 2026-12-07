// Run with: npm test
// Which pages get the app's bridge and may be navigated to (electron/trust.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeIsTrusted } = require('../electron/trust.cjs');

const appPage = path.join(os.tmpdir(), 'Git Gui app', 'resources', 'app.asar', 'dist', 'index.html');
const pageUrl = pathToFileURL(appPage).href;
const built = makeIsTrusted({ devUrl: '', appPage });

test('the built app trusts its own page, with or without a query or #hash', () => {
  assert.equal(built(pageUrl), true);
  assert.equal(built(pageUrl + '#/repo'), true);
  assert.equal(built(pageUrl + '?x=1'), true);
});

test('the built app refuses every other local file, even next to its own page', () => {
  const other = (p) => built(pathToFileURL(p).href);
  assert.equal(other(path.join(path.dirname(appPage), 'evil.html')), false);
  assert.equal(other(path.join(os.tmpdir(), 'Downloads', 'index.html')), false);
  assert.equal(other(path.join(os.homedir(), 'notes.svg')), false);
  assert.equal(built('file://server/share/dist/index.html'), false, 'a file on another computer');
  assert.equal(built(pageUrl.replace('index.html', 'index.html.svg')), false);
});

test('the built app refuses web pages and anything that is not a URL', () => {
  for (const url of ['http://localhost:5173/', 'https://example.com/', 'data:text/html,hi', 'about:blank', '', 'index.html', null]) {
    assert.equal(built(url), false, String(url));
  }
});

test('on Windows the drive letter and folder names may differ in case', { skip: process.platform !== 'win32' }, () => {
  assert.equal(built(pageUrl.toUpperCase().replace('FILE:', 'file:')), true);
});

test('while developing only the dev server is trusted, by its exact origin', () => {
  const dev = makeIsTrusted({ devUrl: 'http://127.0.0.1:5173/', appPage });
  assert.equal(dev('http://127.0.0.1:5173/'), true);
  assert.equal(dev('http://127.0.0.1:5173/src/App.tsx?t=1'), true);
  assert.equal(dev('http://127.0.0.1:5174/'), false, 'another port');
  assert.equal(dev('http://127.0.0.1:5173.evil.test/'), false, 'a host that only starts the same');
  assert.equal(dev('https://127.0.0.1:5173/'), false, 'another scheme');
  assert.equal(dev(pageUrl), false, 'local files are not trusted while developing');
});
