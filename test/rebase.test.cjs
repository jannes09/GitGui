'use strict';
// Run with: npm test
// Rebase, moving a branch (fast-forward / reset) and the ancestry check behind the drag and drop menu
// (electron/handlers.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { call } = require('../electron/handlers.cjs');

const dirs = [];
function git(repo, ...args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
test.after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
async function rpc(method, args) {
  const r = await call(method, args);
  assert.ok(r.ok, r.error);
  return r.data;
}
async function fails(method, args, re) {
  const r = await call(method, args);
  assert.equal(r.ok, false, `${method} should have failed`);
  if (re) assert.match(r.error, re);
}
function write(repo, file, text) {
  fs.writeFileSync(path.join(repo, file), text);
}
function commit(repo, file, text, msg) {
  write(repo, file, text);
  git(repo, 'add', file);
  git(repo, 'commit', '-q', '-m', msg);
  return git(repo, 'rev-parse', 'HEAD');
}

// main: base - m1 ; feature (from base): f1 - f2 ; feature is checked out
function makeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-rebase-'));
  dirs.push(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, 'a.txt', 'base\n', 'base');
  git(repo, 'checkout', '-q', '-b', 'feature');
  commit(repo, 'f.txt', 'one\n', 'f1');
  commit(repo, 'f.txt', 'one\ntwo\n', 'f2');
  git(repo, 'checkout', '-q', 'main');
  commit(repo, 'm.txt', 'main\n', 'm1');
  git(repo, 'checkout', '-q', 'feature');
  return repo;
}
const head = (repo, ref = 'HEAD') => git(repo, 'rev-parse', ref);
const subjects = (repo, range) => git(repo, 'log', '--format=%s', range).split('\n');

test('rebases the checked-out branch onto another branch', async () => {
  const repo = makeRepo();
  const r = await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  assert.equal(r.conflicts, false);
  assert.equal(r.upToDate, false);
  assert.deepEqual(subjects(repo, 'main..feature'), ['f2', 'f1']);
  assert.equal(head(repo, 'feature~2'), head(repo, 'main'));
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'feature');
});

test('rebasing a branch that is not checked out checks it out', async () => {
  const repo = makeRepo();
  git(repo, 'checkout', '-q', 'main');
  const r = await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  assert.equal(r.conflicts, false);
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'feature');
  assert.equal(head(repo, 'feature~2'), head(repo, 'main'));
});

test('says when the branch is already up to date', async () => {
  const repo = makeRepo();
  await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  const again = await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  assert.equal(again.upToDate, true);
});

test('rebases onto a plain commit', async () => {
  const repo = makeRepo();
  const m1 = head(repo, 'main');
  const r = await rpc('rebase', { repo, branch: 'feature', onto: m1 });
  assert.equal(r.conflicts, false);
  assert.equal(head(repo, 'feature~2'), m1);
});

test('stops on conflicts, and Abort puts everything back', async () => {
  const repo = makeRepo();
  git(repo, 'checkout', '-q', 'main');
  commit(repo, 'f.txt', 'different\n', 'm2 touches f.txt');
  git(repo, 'checkout', '-q', 'feature');
  const before = head(repo);
  const r = await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  assert.equal(r.conflicts, true);
  assert.ok(r.files >= 1);
  const status = await rpc('status', { repo });
  assert.equal(status.operation.kind, 'rebase');
  await rpc('operationAbort', { repo });
  assert.equal(head(repo), before);
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'feature');
});

test('uncommitted changes: refused without autostash, kept with it', async () => {
  const repo = makeRepo();
  write(repo, 'a.txt', 'local edit\n');
  await fails('rebase', { repo, branch: 'feature', onto: 'main' });
  assert.equal(head(repo, 'feature~2') === head(repo, 'main'), false);
  const r = await rpc('rebase', { repo, branch: 'feature', onto: 'main', autostash: true });
  assert.equal(r.conflicts, false);
  assert.equal(head(repo, 'feature~2'), head(repo, 'main'));
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'local edit\n');
});

test('refuses names that are not local branches or look like options', async () => {
  const repo = makeRepo();
  await fails('rebase', { repo, branch: 'nope', onto: 'main' }, /not a local branch/);
  await fails('rebase', { repo, branch: 'feature', onto: 'nope' }, /not found/);
  await fails('rebase', { repo, branch: '--exec=calc', onto: 'main' }, /Invalid reference/);
  await fails('rebase', { repo, branch: 'feature', onto: '--root' }, /Invalid reference/);
});

test('fast-forwards a branch that is not checked out, without making it track a remote', async () => {
  const repo = makeRepo();
  // a bare "origin" whose main is ahead of the local main
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-rebase-origin-'));
  dirs.push(origin);
  git(origin, 'init', '-q', '--bare');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'checkout', '-q', 'main');
  const m2 = commit(repo, 'm.txt', 'main\nmore\n', 'm2');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  git(repo, 'checkout', '-q', 'feature');
  const r = await rpc('moveBranch', { repo, branch: 'main', to: 'origin/main', fastForwardOnly: true });
  assert.equal(r.moved, true);
  assert.equal(head(repo, 'main'), m2);
  assert.throws(() => git(repo, 'config', 'branch.main.merge')); // no upstream was set up
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'feature');
});

test('fast-forward is refused when the branch has commits of its own', async () => {
  const repo = makeRepo();
  const mainBefore = head(repo, 'main');
  await fails('moveBranch', { repo, branch: 'main', to: 'feature', fastForwardOnly: true }, /cannot be fast-forwarded/);
  assert.equal(head(repo, 'main'), mainBefore);
});

test('fast-forwards the checked-out branch and its files', async () => {
  const repo = makeRepo();
  await rpc('rebase', { repo, branch: 'feature', onto: 'main' });
  git(repo, 'checkout', '-q', 'main');
  await rpc('moveBranch', { repo, branch: 'main', to: 'feature', fastForwardOnly: true });
  assert.equal(head(repo, 'main'), head(repo, 'feature'));
  assert.equal(fs.readFileSync(path.join(repo, 'f.txt'), 'utf8'), 'one\ntwo\n');
});

test('resets a branch that is not checked out to any commit, but not the checked-out one', async () => {
  const repo = makeRepo();
  const base = head(repo, 'main~1');
  const r = await rpc('moveBranch', { repo, branch: 'main', to: base });
  assert.equal(r.moved, true);
  assert.equal(head(repo, 'main'), base);
  await fails('moveBranch', { repo, branch: 'feature', to: base }, /reset options/);
  assert.deepEqual(await rpc('moveBranch', { repo, branch: 'main', to: base }), { moved: false });
});

test('relation tells which history contains which', async () => {
  const repo = makeRepo();
  const base = head(repo, 'main~1');
  assert.deepEqual(await rpc('relation', { repo, a: 'feature', b: 'main' }), { aInB: false, bInA: false });
  assert.deepEqual(await rpc('relation', { repo, a: base, b: 'feature' }), { aInB: true, bInA: false });
  assert.deepEqual(await rpc('relation', { repo, a: 'main', b: 'main' }), { aInB: true, bInA: true });
});
