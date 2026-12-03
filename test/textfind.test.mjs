// Run with: npm test
// Finding text in the diff view (src/textFind.ts; Node strips the types).
import test from 'node:test';
import assert from 'node:assert/strict';
import { findAll, locate, selectionQuery, stepMatch } from '../src/textFind.ts';

test('finds every occurrence, without overlaps', () => {
  assert.deepEqual(findAll('foo bar foo', 'foo', true), [[0, 3], [8, 11]]);
  assert.deepEqual(findAll('aaaa', 'aa', true), [[0, 2], [2, 4]]);
  assert.deepEqual(findAll('abc', '', true), []);
  assert.deepEqual(findAll('abc', 'x', true), []);
});

test('case-insensitive search keeps the offsets of the original text', () => {
  assert.deepEqual(findAll('Foo FOO foo', 'foo', false), [[0, 3], [4, 7], [8, 11]]);
  assert.deepEqual(findAll('Foo FOO foo', 'foo', true), [[8, 11]]);
  // "İ" lower-cases to two characters; a toLowerCase() based search would shift every later offset
  assert.deepEqual(findAll('İx x', 'x', false), [[1, 2], [3, 4]]);
});

test('characters that mean something in a regular expression are taken literally', () => {
  assert.deepEqual(findAll('a.b axb a.b', 'a.b', true), [[0, 3], [8, 11]]);
  assert.deepEqual(findAll('f(x) + [1] * $y', '(x)', true), [[1, 4]]);
  assert.deepEqual(findAll('a\\b', '\\', true), [[1, 2]]);
});

test('stops at the limit', () => {
  assert.equal(findAll('x'.repeat(100), 'x', true, 10).length, 10);
});

test('selection worth highlighting: one line, some text, not huge', () => {
  assert.equal(selectionQuery('count'), 'count');
  assert.equal(selectionQuery(' count '), ' count ');
  assert.equal(selectionQuery(''), null);
  assert.equal(selectionQuery('   '), null);
  assert.equal(selectionQuery('a\nb'), null);
  assert.equal(selectionQuery('x'.repeat(201)), null);
});

test('locate maps a line offset to a text node and an offset in it', () => {
  // nodes "foo", "bar", "baz" start at 0, 3, 6
  const starts = [0, 3, 6];
  assert.deepEqual(locate(starts, 0, false), [0, 0]);
  assert.deepEqual(locate(starts, 3, false), [1, 0]); // a start on a boundary goes into the next node
  assert.deepEqual(locate(starts, 3, true), [0, 3]); // an end on a boundary stays in the previous one
  assert.deepEqual(locate(starts, 7, true), [2, 1]);
  assert.deepEqual(locate([0], 5, true), [0, 5]);
});

test('stepping through matches wraps around', () => {
  assert.equal(stepMatch(-1, 3, 1), 0);
  assert.equal(stepMatch(-1, 3, -1), 2);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(0, 0, 1), -1);
});
