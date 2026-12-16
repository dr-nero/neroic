import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, mergePicks, textDelta } from './incremental.js';

test('textDelta', () => {
  assert.equal(textDelta('abc', 'abc def'), 'def');
  assert.equal(textDelta('abc', 'abc'), '');
  assert.equal(textDelta('abc', 'aXc'), null);
  assert.equal(textDelta('abc', 'ab'), null);
});

test('mergePicks keeps old on null and overrides on value', () => {
  const old = { a: { value: 'x', quote: 'qx', from: 'text', at: 1 }, b: { value: null, quote: null, from: 'text', at: 1 } };
  const next = { a: { value: null, quote: null }, b: { value: 'p', quote: 'qp' }, c: { value: 'z', quote: 'qz' } };
  const merged = mergePicks(old, next, { from: 'followup', at: 2 });
  assert.equal(merged.a.value, 'x');
  assert.equal(merged.a.from, 'text');
  assert.deepEqual(merged.b, { value: 'p', quote: 'qp', from: 'followup', at: 2 });
  assert.equal(merged.c.value, 'z');
});

test('mergePicks adds null placeholder for new unanswered field', () => {
  const merged = mergePicks({}, { a: { value: null, quote: null } }, { from: 'text', at: 1 });
  assert.equal(merged.a.value, null);
});

test('changedFields', () => {
  const f = (id, options = ['x'], en = id) => ({ id, label: { en, de: en }, required: false, options });
  const oldList = { fields: [f('a'), f('b'), f('c')] };
  const newList = { fields: [f('a'), f('b', ['x', 'y']), f('d')] };
  assert.deepEqual(changedFields(oldList, newList), { added: ['d'], changed: ['b'], removed: ['c'] });
  assert.deepEqual(changedFields(oldList, oldList), { added: [], changed: [], removed: [] });
});
