import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendAnswer, canFinalize, followUps, isReady, scorePicks, visitStatus } from './followup.js';

const list = { fields: [
  { id: 'a', label: { en: 'Alpha', de: 'Alfa' }, required: true, options: ['x', 'y'] },
  { id: 'b', label: { en: 'Beta', de: 'Beta' }, required: false, options: ['p'] },
] };
const pick = value => ({ value, quote: value });

test('followUps lists unanswered fields in order', () => {
  const rows = followUps({ a: pick(null) }, list);
  assert.deepEqual(rows.map(r => r.fieldId), ['a', 'b']);
  assert.equal(rows[0].question.en, 'What is the Alpha?');
  assert.match(rows[0].question.de, /Alfa/);
});

test('all filled means no follow-ups and ready', () => {
  const rows = followUps({ a: pick('x'), b: pick('p') }, list);
  assert.equal(rows.length, 0);
  assert.ok(isReady(rows));
});

test('optional-only gap is still ready', () => {
  const rows = followUps({ a: pick('x') }, list);
  assert.equal(rows.length, 1);
  assert.ok(isReady(rows));
});

test('visitStatus covers all values and finalizedAt wins', () => {
  const open = followUps({}, list);
  assert.equal(visitStatus({ finalizedAt: null }, open), 'needs_followup');
  assert.equal(visitStatus({ finalizedAt: null }, []), 'ready');
  assert.equal(visitStatus({ finalizedAt: '2026-01-01' }, open), 'finalized');
});

test('canFinalize only when ready', () => {
  assert.ok(canFinalize('ready'));
  assert.ok(!canFinalize('needs_followup'));
  assert.ok(!canFinalize('finalized'));
});

test('appendAnswer appends, trims, and rejects empty', () => {
  assert.equal(appendAnswer('hi', list.fields[0], '  x  '), 'hi\n\nFollow-up - Alpha: x');
  assert.equal(appendAnswer('', list.fields[0], 'z'.repeat(600)).length, '\n\nFollow-up - Alpha: '.length + 500);
  assert.throws(() => appendAnswer('hi', list.fields[0], '  '), error => error.message === 'answer_required' && error.status === 400);
  assert.throws(() => appendAnswer('hi', list.fields[0], undefined), /answer_required/);
});

test('scorePicks counts matches including null truth', () => {
  const truth = { a: 'x', b: null, c: 'q' };
  assert.deepEqual(scorePicks({ a: pick('x'), b: pick(null), c: pick('z') }, truth), { correct: 2, total: 3 });
  assert.deepEqual(scorePicks({ b: pick('p') }, { b: null }), { correct: 0, total: 1 });
  assert.deepEqual(scorePicks({}, {}), { correct: 0, total: 0 });
});
