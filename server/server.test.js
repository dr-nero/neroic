import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let dir, server, base, app;
const analysed = [];

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'survey-'));
  process.env.DATA_DIR = dir;
  delete process.env.OPENAI_API_KEY;
  const mod = await import('./server.js');
  app = mod.app;
  const real = app.locals.extract;
  app.locals.extract = (text, ...rest) => { analysed.push(text); return real(text, ...rest); };
  await mod.initialize();
  await new Promise(resolve => { server = app.listen(0, resolve); });
  base = 'http://localhost:' + server.address().port;
});
after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });

const call = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const create = async text => (await call('POST', '/api/visits', { title: 'T', text, lang: 'en' })).body;
const required = view => view.followUps.filter(row => row.required);
const answerAll = async id => {
  let view = (await call('GET', '/api/visits/' + id)).body;
  for (const row of required(view)) view = (await call('POST', `/api/visits/${id}/followups`, { fieldId: row.fieldId, answer: row.options[0] })).body;
  return view;
};

test('seeds are listed', async () => {
  const { body } = await call('GET', '/api/visits');
  assert.ok(['home-1', 'home-2', 'home-3'].every(id => body.some(row => row.id === id)));
});

test('create returns a stub view with follow-ups; bad input and unknown ids fail', async () => {
  const view = await create('We have a gas boiler and a 63 A fuse.');
  assert.equal(view.survey.provider, 'stub');
  assert.equal(view.survey.items.heating_type.value, 'Gas boiler');
  assert.ok(view.followUps.length > 0);
  assert.equal(view.truth, undefined);
  assert.equal((await call('POST', '/api/visits', { title: '', text: 'x' })).status, 400);
  assert.equal((await call('GET', '/api/visits/nope-nope')).status, 404);
});

test('follow-up analyses only the answer and keeps earlier picks', async () => {
  const view = await create('Gas boiler at home.');
  analysed.length = 0;
  const next = (await call('POST', `/api/visits/${view.id}/followups`, { fieldId: 'main_fuse_rating', answer: '63 A' })).body;
  assert.deepEqual(analysed, ['Main fuse rating: 63 A']);
  assert.equal(next.survey.items.main_fuse_rating.value, '63 A');
  assert.equal(next.survey.items.main_fuse_rating.from, 'followup');
  assert.equal(next.survey.items.heating_type.value, 'Gas boiler');
  assert.equal(next.answers.length, 1);
  assert.equal(next.survey.lastRun.mode, 'delta');
});

test('appending text analyses only the appended part; identical text makes no call', async () => {
  const view = await create('Gas boiler at home.');
  analysed.length = 0;
  const next = (await call('PUT', `/api/visits/${view.id}/text`, { text: 'Gas boiler at home. The fuse is 80 A.' })).body;
  assert.deepEqual(analysed, ['The fuse is 80 A.']);
  assert.equal(next.survey.items.main_fuse_rating.value, '80 A');
  analysed.length = 0;
  await call('PUT', `/api/visits/${view.id}/text`, { text: 'Gas boiler at home. The fuse is 80 A.' });
  assert.equal(analysed.length, 0);
});

test('finalize lifecycle with correction after reopen', async () => {
  const view = await create('Plain text with no facts.');
  assert.equal(view.status, 'needs_followup');
  assert.deepEqual(await call('POST', `/api/visits/${view.id}/finalize`).then(r => [r.status, r.body.error]), [409, 'not_ready']);
  const ready = await answerAll(view.id);
  assert.equal(ready.status, 'ready');
  const done = (await call('POST', `/api/visits/${view.id}/finalize`)).body;
  assert.equal(done.status, 'finalized');
  const blocked = await call('POST', `/api/visits/${view.id}/followups`, { fieldId: 'heating_type', answer: 'Heat pump' });
  assert.deepEqual([blocked.status, blocked.body.error], [409, 'visit_finalized']);
  await call('POST', `/api/visits/${view.id}/reopen`);
  const fixed = (await call('POST', `/api/visits/${view.id}/followups`, { fieldId: 'heating_type', answer: 'Heat pump' })).body;
  assert.equal(fixed.survey.items.heating_type.value, 'Heat pump');
  assert.equal(fixed.survey.items.heating_type.from, 'correction');
});

test('option list change marks fields stale and refresh analyses only them', async () => {
  const view = await create('The roof is Slate. Parking is a garage.');
  const list = (await call('GET', '/api/options')).body;
  const extra = { id: 'parking', label: { en: 'Parking', de: 'Parkplatz' }, required: false, options: ['Garage', 'Street'] };
  assert.equal((await call('PUT', '/api/options', { fields: [...list.fields, extra] })).status, 200);
  const stale = (await call('GET', '/api/visits/' + view.id)).body;
  assert.deepEqual(stale.survey.staleFields, ['parking']);
  analysed.length = 0;
  const fresh = (await call('POST', `/api/visits/${view.id}/refresh`)).body;
  assert.equal(analysed.length, 1);
  assert.equal(fresh.survey.items.parking.value, 'Garage');
  assert.equal(fresh.survey.lastRun.mode, 'fields');
  assert.equal(fresh.survey.lastRun.fields, 1);
  assert.deepEqual(fresh.survey.staleFields, []);
  assert.equal(fresh.survey.items.roof_material.value, 'Slate');
  await call('PUT', '/api/options', list);
});

test('invalid option list gives 400, mock gives 503 without key', async () => {
  assert.equal((await call('PUT', '/api/options', { fields: [] })).status, 400);
  const mock = await call('POST', '/api/visits/mock', { lang: 'en' });
  assert.deepEqual([mock.status, mock.body.error], [503, 'openai_key_required']);
});

test('export includes status and answers', async () => {
  const view = await create('Gas boiler.');
  const { body } = await call('GET', `/api/visits/${view.id}/export`);
  assert.equal(body.schemaVersion, '2.0');
  assert.equal(body.visit.status, 'needs_followup');
  assert.ok(Array.isArray(body.visit.answers));
});
