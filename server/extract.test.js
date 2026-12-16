import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSchema, extractSurvey, normalizePicks, stubExtract } from './extract.js';
import { fakeClient, list } from './fixtures.js';

test('schema enums include null and are strict', () => {
  const schema = buildSchema(list);
  assert.deepEqual(schema.properties.heat.properties.value.enum, ['Gas boiler', 'Heat pump', null]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['heat', 'fuse']);
});

test('normalizePicks drops out-of-list values and fills missing fields', () => {
  const items = normalizePicks({ heat: { value: 'Coal', quote: 'x' }, fuse: { value: '63 A', quote: '63 A' } }, list);
  assert.deepEqual(items.heat, { value: null, quote: null });
  assert.equal(items.fuse.value, '63 A');
  assert.deepEqual(normalizePicks(null, list).fuse, { value: null, quote: null });
});

test('stub: one match, no match, ambiguous', () => {
  const one = stubExtract('We have a gas boiler.', list);
  assert.equal(one.items.heat.value, 'Gas boiler');
  assert.equal(one.items.heat.quote, 'gas boiler');
  assert.equal(one.provider, 'stub');
  assert.equal(stubExtract('nothing here', list).items.heat.value, null);
  assert.equal(stubExtract('gas boiler and heat pump', list).items.heat.value, null);
});

test('extractSurvey with client uses json_schema and normalizes', async () => {
  const client = fakeClient({ heat: { value: 'Heat pump', quote: 'a heat pump' }, fuse: { value: '99 A', quote: 'q' } });
  const result = await extractSurvey('We want a heat pump', list, { client, model: 'm' });
  assert.equal(result.provider, 'openai');
  assert.equal(result.items.heat.value, 'Heat pump');
  assert.equal(result.items.fuse.value, null);
  assert.equal(client.calls[0].response_format.type, 'json_schema');
  assert.equal(client.calls[0].messages[1].content, 'We want a heat pump');
});

test('extractSurvey without client falls back to stub', async () => {
  assert.equal((await extractSurvey('gas boiler', list, { client: null, model: 'm' })).provider, 'stub');
});
