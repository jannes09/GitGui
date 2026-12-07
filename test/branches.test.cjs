'use strict';
// Run with: npm test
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
function temp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
async function rpc(method, args) {
  const r = await call(method, args);
  assert.ok(r.ok, r.error);
  return r.data;
}
test.after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

// a working repository with a bare "origin" that already has branch `topic`
function makeRepoWithRemote() {
  const origin = temp('gitgui-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const repo = temp('gitgui-branches-');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'first');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'branch', 'topic');
  git(repo, 'push', '-q', '-u', 'origin', 'topic');
  return { repo, origin };
}

test('deleting a branch on the remote removes it there and its remote-tracking ref here', async () => {
  const { repo, origin } = makeRepoWithRemote();
  assert.match(git(origin, 'branch', '--list', 'topic'), /topic/);

  await rpc('deleteRemoteBranch', { repo, remote: 'origin', branch: 'topic' });

  assert.equal(git(origin, 'branch', '--list', 'topic'), '', 'gone from the remote');
  const refs = await rpc('refs', { repo });
  assert.equal(refs.remoteBranches.some((b) => b.name === 'origin/topic'), false, 'gone from the remote-tracking refs');
  assert.equal(refs.branches.some((b) => b.name === 'topic'), true, 'the local branch is untouched');
});

test('local and remote deletion are separate, and the local one refuses unmerged work', async () => {
  const { repo, origin } = makeRepoWithRemote();
  git(repo, 'checkout', '-q', 'topic');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'only here\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'unmerged work');
  git(repo, 'checkout', '-q', 'main');

  const refused = await call('deleteBranch', { repo, name: 'topic' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /not fully merged/);

  await rpc('deleteBranch', { repo, name: 'topic', force: true });
  assert.equal((await rpc('refs', { repo })).branches.some((b) => b.name === 'topic'), false);
  assert.match(git(origin, 'branch', '--list', 'topic'), /topic/, 'the remote copy is still there');
});

// `topic` gets two commits of its own, then main takes them as one squash commit (as a squash-merged pull request does)
function makeSquashMerged() {
  const { repo, origin } = makeRepoWithRemote();
  git(repo, 'checkout', '-q', 'topic');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'feature\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'feature, part 1');
  fs.appendFileSync(path.join(repo, 'a.txt'), 'two\n');
  git(repo, 'commit', '-q', '-am', 'feature, part 2');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--squash', 'topic');
  git(repo, 'commit', '-q', '-m', 'Merged PR 1: feature');
  return { repo, origin };
}
const hasBranch = async (repo, name) => (await rpc('refs', { repo })).branches.some((b) => b.name === name);

test('a squash-merged branch is deleted without asking, and says where its changes are', async () => {
  const { repo } = makeSquashMerged();
  const r = await rpc('deleteBranch', { repo, name: 'topic' });
  assert.deepEqual(r, { landedOn: 'main', via: null });
  assert.equal(await hasBranch(repo, 'topic'), false);
});

test('a branch that really is merged is deleted as before', async () => {
  const { repo } = makeRepoWithRemote();
  git(repo, 'branch', 'done');
  assert.deepEqual(await rpc('deleteBranch', { repo, name: 'done' }), { landedOn: null, via: null });
  assert.equal(await hasBranch(repo, 'done'), false);
});

test('a squash merge that is only on origin/main so far (local main is behind) is found there', async () => {
  const { repo } = makeSquashMerged();
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  const r = await rpc('deleteBranch', { repo, name: 'topic' });
  assert.equal(r.landedOn, 'origin/main');
});

test('a squash-merged branch is still found after main has moved on', async () => {
  const other = makeSquashMerged().repo;
  fs.writeFileSync(path.join(other, 'c.txt'), 'later work\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'later work in another file');
  assert.deepEqual(await rpc('deleteBranch', { repo: other, name: 'topic' }), { landedOn: 'main', via: null });

  // later work right next to the branch's own line: merging the branch into main now conflicts, so the squash
  // commit itself is what shows its changes arrived
  const same = makeSquashMerged().repo;
  fs.appendFileSync(path.join(same, 'a.txt'), 'three\n');
  git(same, 'commit', '-q', '-am', 'later work on the same lines');
  assert.deepEqual(await rpc('deleteBranch', { repo: same, name: 'topic' }), { landedOn: 'main', via: 'Merged PR 1: feature' });
});

test('a branch with work after its squash merge, or one main reverted, is still refused', async () => {
  const more = makeSquashMerged().repo;
  git(more, 'checkout', '-q', 'topic');
  fs.writeFileSync(path.join(more, 'd.txt'), 'after the merge\n');
  git(more, 'add', '.');
  git(more, 'commit', '-q', '-m', 'after the merge');
  git(more, 'checkout', '-q', 'main');
  const r1 = await call('deleteBranch', { repo: more, name: 'topic' });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /not fully merged/);
  assert.equal(await hasBranch(more, 'topic'), true);

  const reverted = makeSquashMerged().repo;
  git(reverted, 'revert', '--no-edit', 'HEAD');
  const r2 = await call('deleteBranch', { repo: reverted, name: 'topic' });
  assert.equal(r2.ok, false);
  assert.equal(await hasBranch(reverted, 'topic'), true);
});

test('remote deletion refuses unknown remotes and option-like names', async () => {
  const { repo } = makeRepoWithRemote();
  for (const args of [
    { remote: 'nowhere', branch: 'topic' },
    { remote: 'origin', branch: '--all' },
    { remote: '--mirror', branch: 'topic' },
  ]) {
    assert.equal((await call('deleteRemoteBranch', { repo, ...args })).ok, false, JSON.stringify(args));
  }
  assert.equal((await rpc('refs', { repo })).remoteBranches.some((b) => b.name === 'origin/topic'), true);
});
