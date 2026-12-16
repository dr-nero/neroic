import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOptionList, parseOptionList } from './options.js';

const field = (over = {}) => ({ id: 'a', label: { en: 'A', de: 'A' }, required: true, options: ['x', 'y'], ...over });

test('default list is valid and skips free-text fields', () => {
  assert.deepEqual(parseOptionList(defaultOptionList), defaultOptionList);
  assert.ok(!defaultOptionList.fields.some(f => f.id === 'site_address' || f.id === 'meter_id'));
  assert.ok(defaultOptionList.fields.find(f => f.id === 'heating_type').required);
});

test('rejects bad lists', () => {
  const bad = [
    null, {}, { fields: [] },
    { fields: [field(), field()] },
    { fields: [field({ id: 'Bad Id' })] },
    { fields: [field({ label: {} })] },
    { fields: [field({ options: [] })] },
    { fields: [field({ options: ['x', 'x'] })] },
    { fields: Array.from({ length: 51 }, (_, i) => field({ id: 'f' + i })) },
    { fields: [field({ options: Array.from({ length: 31 }, (_, i) => 'o' + i) })] },
  ];
  for (const input of bad) assert.throws(() => parseOptionList(input), error => error.message === 'invalid_option_list' && error.status === 400);
});

test('trims and defaults de label', () => {
  const list = parseOptionList({ fields: [field({ label: { en: ' A ' }, options: [' x '] })] });
  assert.deepEqual(list.fields[0].label, { en: 'A', de: 'A' });
  assert.deepEqual(list.fields[0].options, ['x']);
});
