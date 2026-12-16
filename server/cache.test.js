import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cachedExtract, memoryStore } from './cache.js';
import { fakeClient, list } from './fixtures.js';

const reply = { heat: { value: 'Gas boiler', quote: 'gas boiler' }, fuse: { value: null, quote: null } };

test('second identical call is a cache hit with no client call', async () => {
  const client = fakeClient(reply);
  const store = memoryStore();
  const first = await cachedExtract('gas boiler', list, { client, model: 'm', store });
  const second = await cachedExtract('gas boiler', list, { client, model: 'm', store });
  assert.equal(first.cacheHit, false);
  assert.equal(second.cacheHit, true);
  assert.equal(second.items.heat.value, 'Gas boiler');
  assert.equal(client.calls.length, 1);
});

test('different text or option list misses', async () => {
  const client = fakeClient(reply);
  const store = memoryStore();
  await cachedExtract('gas boiler', list, { client, model: 'm', store });
  await cachedExtract('gas boiler!', list, { client, model: 'm', store });
  await cachedExtract('gas boiler', { fields: [list.fields[0]] }, { client, model: 'm', store });
  assert.equal(client.calls.length, 3);
});

test('empty text makes no call', async () => {
  const client = fakeClient(reply);
  const result = await cachedExtract('   ', list, { client, model: 'm', store: memoryStore() });
  assert.equal(client.calls.length, 0);
  assert.equal(result.items.heat.value, null);
});
