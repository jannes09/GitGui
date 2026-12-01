// Run with: npm test
// The menu shown when a branch is dropped on another branch or a commit (src/dropActions.ts; Node strips the types).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropMenu, isSameRef } from '../src/dropActions.ts';

const local = (name, hash = 'a'.repeat(40)) => ({ kind: 'branch', name, hash });
const remote = (name, hash = 'b'.repeat(40)) => ({ kind: 'remote', name, hash });
const commit = (hash = 'c'.repeat(40)) => ({ kind: 'commit', hash });
const apart = { aInB: false, bInA: false };
const labels = (m) => m.choices.map((c) => (c.disabled ? `(${c.label})` : c.label));

test('local branch onto local branch: merge, rebase', () => {
  const m = dropMenu(local('feature'), local('main'), 'feature', apart);
  assert.deepEqual(labels(m), ['Merge feature into main', 'Rebase feature onto main']);
  assert.deepEqual(m.choices[0].action, { type: 'merge', source: 'feature', into: 'main' });
  assert.deepEqual(m.choices[1].action, { type: 'rebase', branch: 'feature', onto: 'main' });
});

test('target behind the dragged branch: fast-forward offered, rebase greyed out', () => {
  const m = dropMenu(local('feature'), local('main'), 'main', { aInB: false, bInA: true });
  assert.deepEqual(labels(m), ['Merge feature into main', '(Rebase feature onto main)', 'Fast-forward main to feature']);
  assert.deepEqual(m.choices[2].action, { type: 'fastForward', branch: 'main', to: 'feature' });
});

test('dragged branch already merged into the target: merge greyed out', () => {
  const m = dropMenu(local('feature'), local('main'), 'main', { aInB: true, bInA: false });
  assert.deepEqual(labels(m), ['(Merge feature into main)', 'Rebase feature onto main']);
  assert.match(m.choices[0].disabled, /already has every commit/);
});

test('remote branch onto local branch: merge and fast-forward, no rebase', () => {
  const m = dropMenu(remote('origin/main'), local('main'), 'main', { aInB: false, bInA: true });
  assert.deepEqual(labels(m), ['Merge origin/main into main', 'Fast-forward main to origin/main']);
});

test('local branch onto remote branch: only rebase', () => {
  const m = dropMenu(local('feature'), remote('origin/main'), 'feature', apart);
  assert.deepEqual(labels(m), ['Rebase feature onto origin/main']);
});

test('remote onto remote: nothing, with a hint', () => {
  const m = dropMenu(remote('origin/a'), remote('origin/b'), 'main', apart);
  assert.equal(m.choices.length, 0);
  assert.match(m.note, /local branch/);
});

test('same commit: nothing to do, said; dropped on itself: ignored', () => {
  const same = dropMenu(local('feature'), local('main'), 'main', { aInB: true, bInA: true });
  assert.equal(same.choices.length, 0);
  assert.match(same.note, /same commit/);
  const self = dropMenu(local('main'), local('main'), 'main', { aInB: true, bInA: true });
  assert.deepEqual(self, { choices: [] });
  assert.equal(isSameRef(local('main'), local('main')), true);
  assert.equal(isSameRef(local('main'), remote('main')), false);
});

test('onto a commit, checked-out branch: rebase and the three reset modes', () => {
  const m = dropMenu(local('feature'), commit('1234567890'.repeat(4)), 'feature', apart);
  assert.deepEqual(labels(m), [
    'Rebase feature onto 1234567',
    'Reset feature to 1234567 (soft)',
    'Reset feature to 1234567 (mixed)',
    'Reset feature to 1234567 (hard)…',
  ]);
  assert.equal(m.choices[3].danger, true);
  assert.deepEqual(m.choices[3].action, { type: 'reset', branch: 'feature', hash: '1234567890'.repeat(4), mode: 'hard' });
});

test('onto a commit, other branch: rebase and a plain reset', () => {
  const m = dropMenu(local('topic'), commit(), 'main', { aInB: false, bInA: true });
  assert.deepEqual(labels(m), ['(Rebase topic onto ccccccc)', 'Reset topic to ccccccc']);
  assert.deepEqual(m.choices[1].action, { type: 'reset', branch: 'topic', hash: 'c'.repeat(40) });
});

test('onto a commit: remote branch gets a hint, its own commit is ignored', () => {
  assert.match(dropMenu(remote('origin/x'), commit(), 'main', apart).note, /local branch/);
  assert.deepEqual(dropMenu(local('main'), commit(), 'main', { aInB: true, bInA: true }), { choices: [] });
});
