import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMock, pickTruth } from './mock.js';
import { list } from './fixtures.js';

const client = () => {
  const calls = [];
  return { calls, chat: { completions: { create: async args => { calls.push(args); return { choices: [{ message: { content: ' A transcript. ' } }] }; } } } };
};

test('pickTruth leaves some fields blank and picks valid options', () => {
  const truth = pickTruth(list, () => 0);
  assert.equal(Object.values(truth).filter(v => v === null).length, 1);
  for (const field of list.fields) assert.ok(truth[field.id] === null || field.options.includes(truth[field.id]));
});

test('generateMock throws 503 without a client', async () => {
  await assert.rejects(generateMock(list, { client: null }), error => error.message === 'openai_key_required' && error.status === 503);
});

test('generateMock returns text, truth and prompts the truth values', async () => {
  const fake = client();
  const result = await generateMock(list, { client: fake, model: 'm', lang: 'de', random: () => 0.99 });
  assert.equal(result.text, 'A transcript.');
  assert.match(result.title, /^Synthetic visit /);
  const given = Object.entries(result.truth).filter(([, v]) => v);
  assert.ok(given.length >= 1);
  for (const [, value] of given) assert.ok(fake.calls[0].messages[0].content.includes(value));
  assert.match(fake.calls[0].messages[0].content, /German/);
});
