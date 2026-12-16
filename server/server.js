import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { defaultOptionList, parseOptionList } from './options.js';
import { appendAnswer, canFinalize, followUps, scorePicks, visitStatus } from './followup.js';
import { changedFields, mergePicks, textDelta } from './incremental.js';
import { cachedExtract, fileStore } from './cache.js';
import { getClient, model } from './llm.js';
import { generateMock } from './mock.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const data = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const visitsDir = path.join(data, 'visits');
const optionsFile = path.join(data, 'options.json');
const sampleIds = ['home-1', 'home-2', 'home-3'];
const validId = /^[a-z0-9-]{3,40}$/;
const maxText = 20000;
const order = { needs_followup: 0, ready: 1, finalized: 2 };

const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const fail = (status, code) => { throw Object.assign(new Error(code), { status }); };
const language = lang => lang === 'de' ? 'de' : 'en';
const visitFile = id => path.join(visitsDir, id, 'visit.json');
const store = fileStore(path.join(data, 'cache'));
const queues = new Map();

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  await writeFile(temp, JSON.stringify(value));
  await rename(temp, file);
}

const getOptions = async () => (await readJson(optionsFile)) ?? defaultOptionList;

async function getVisit(id) {
  if (!validId.test(id)) fail(404, 'visit_not_found');
  return (await readJson(visitFile(id))) ?? fail(404, 'visit_not_found');
}

function update(id, handler) {
  const before = queues.get(id) || Promise.resolve();
  const result = before.catch(() => {}).then(async () => {
    const visit = await getVisit(id);
    await handler(visit);
    await writeJson(visitFile(id), visit);
    return visit;
  });
  queues.set(id, result);
  return result.finally(() => { if (queues.get(id) === result) queues.delete(id); });
}

export const app = express();
app.locals.extract = cachedExtract;

async function analyse(input, list) {
  try {
    return await app.locals.extract(input, list, { client: getClient(), model: model(), store });
  } catch (error) {
    console.error('extraction failed:', error.name, error.status ?? '');
    return fail(502, 'extraction_failed');
  }
}

const runInfo = (result, mode, input, fields) => ({ mode: result.cacheHit ? 'cache_hit' : mode, chars: input.length, fields });

function applyRun(visit, result, mode, input, fieldCount, items) {
  visit.survey = {
    provider: result.provider, model: result.model, extractedAt: result.extractedAt,
    items, lastRun: runInfo(result, mode, input, fieldCount),
  };
}

async function fullExtract(visit, list, from = 'text') {
  const result = await analyse(visit.text, list);
  const at = new Date().toISOString();
  applyRun(visit, result, 'full', visit.text, list.fields.length, mergePicks({}, result.items, { from, at }));
  visit.optionSnapshot = list;
}

function present(visit, list) {
  const ids = new Set(list.fields.map(field => field.id));
  const items = Object.fromEntries(Object.entries(visit.survey.items).filter(([id]) => ids.has(id)));
  const rows = followUps(items, list);
  const { added, changed } = changedFields(visit.optionSnapshot, list);
  const { truth, optionSnapshot, ...rest } = visit;
  return {
    ...rest,
    survey: { ...visit.survey, items, staleFields: [...added, ...changed] },
    followUps: rows,
    status: visitStatus(visit, rows),
    score: truth ? scorePicks(items, truth) : null,
  };
}

const summary = view => ({
  id: view.id, title: view.title, lang: view.lang, synthetic: view.synthetic, createdAt: view.createdAt,
  status: view.status, openFollowUps: view.followUps.filter(row => row.required).length,
});

function newVisit({ id = randomUUID(), title, text, lang, synthetic = false, truth = null }) {
  return {
    id, title, lang, synthetic, createdAt: new Date().toISOString(), text, truth,
    survey: { provider: null, model: null, extractedAt: null, items: {}, lastRun: null },
    answers: [], finalizedAt: null, optionSnapshot: null,
  };
}

async function createVisit(fields) {
  const list = await getOptions();
  const visit = newVisit(fields);
  await fullExtract(visit, list);
  await writeJson(visitFile(visit.id), visit);
  return present(visit, list);
}

const notFinalized = visit => { if (visit.finalizedAt) fail(409, 'visit_finalized'); };

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '256kb' }));

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.get('/api/options', async (req, res) => res.json(await getOptions()));
app.put('/api/options', async (req, res) => {
  const list = parseOptionList(req.body);
  await writeJson(optionsFile, list);
  res.json(list);
});

app.get('/api/visits', async (req, res) => {
  const list = await getOptions();
  const dirs = await readdir(visitsDir, { withFileTypes: true }).catch(() => []);
  const views = await Promise.all(dirs.filter(row => row.isDirectory() && validId.test(row.name))
    .map(row => readJson(visitFile(row.name)).then(visit => visit && present(visit, list))));
  res.json(views.filter(Boolean).map(summary)
    .sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt)));
});

app.post('/api/visits', async (req, res) => {
  const title = clean(req.body?.title, 120);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!title) fail(400, 'title_required');
  if (!text) fail(400, 'text_required');
  if (text.length > maxText) fail(400, 'text_too_long');
  res.status(201).json(await createVisit({ title, text, lang: language(req.body.lang) }));
});

app.post('/api/visits/mock', async (req, res) => {
  const list = await getOptions();
  const lang = language(req.body?.lang);
  let mock;
  try {
    mock = await generateMock(list, { client: getClient(), model: model(), lang });
  } catch (error) {
    if (error.message === 'openai_key_required') throw error;
    console.error('mock failed:', error.name, error.status ?? '');
    fail(502, 'extraction_failed');
  }
  const text = mock.text.slice(0, maxText);
  if (!text) fail(502, 'extraction_failed');
  res.status(201).json(await createVisit({ title: mock.title, text, lang, synthetic: true, truth: mock.truth }));
});

app.get('/api/visits/:id', async (req, res) => res.json(present(await getVisit(req.params.id), await getOptions())));

app.put('/api/visits/:id/text', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) fail(400, 'text_required');
  if (text.length > maxText) fail(400, 'text_too_long');
  const list = await getOptions();
  const result = await update(req.params.id, async visit => {
    notFinalized(visit);
    const delta = textDelta(visit.text, text);
    if (delta === '') return;
    visit.text = text;
    if (delta === null) return fullExtract(visit, list);
    const found = await analyse(delta, list);
    const at = new Date().toISOString();
    applyRun(visit, found, 'delta', delta, list.fields.length, mergePicks(visit.survey.items, found.items, { from: 'text', at }));
  });
  res.json(present(result, list));
});

app.post('/api/visits/:id/followups', async (req, res) => {
  const list = await getOptions();
  const field = list.fields.find(row => row.id === req.body?.fieldId);
  if (!field) fail(404, 'field_not_found');
  const answer = req.body.answer;
  const result = await update(req.params.id, async visit => {
    notFinalized(visit);
    visit.text = appendAnswer(visit.text, field, answer);
    const given = answer.trim().slice(0, 500);
    const delta = field.label.en + ': ' + given;
    const found = await analyse(delta, list);
    const exact = field.options.find(option => option.toLowerCase() === given.toLowerCase());
    if (exact) found.items = { ...found.items, [field.id]: { value: exact, quote: given } };
    const had = Boolean(visit.survey.items[field.id]?.value);
    const at = new Date().toISOString();
    visit.answers.push({ fieldId: field.id, answer: given, at });
    applyRun(visit, found, 'delta', delta, list.fields.length,
      mergePicks(visit.survey.items, found.items, { from: had ? 'correction' : 'followup', at }));
  });
  res.json(present(result, list));
});

app.post('/api/visits/:id/refresh', async (req, res) => {
  const list = await getOptions();
  const result = await update(req.params.id, async visit => {
    notFinalized(visit);
    const { added, changed, removed } = changedFields(visit.optionSnapshot, list);
    const items = { ...visit.survey.items };
    for (const id of [...removed, ...changed]) delete items[id];
    const todo = list.fields.filter(field => added.includes(field.id) || changed.includes(field.id));
    if (todo.length === 0) { visit.survey.items = items; visit.optionSnapshot = list; return; }
    const found = await analyse(visit.text, { fields: todo });
    applyRun(visit, found, 'fields', visit.text, todo.length, mergePicks(items, found.items, { from: 'text', at: new Date().toISOString() }));
    visit.optionSnapshot = list;
  });
  res.json(present(result, list));
});

app.post('/api/visits/:id/finalize', async (req, res) => {
  const list = await getOptions();
  const result = await update(req.params.id, visit => {
    notFinalized(visit);
    if (!canFinalize(present(visit, list).status)) fail(409, 'not_ready');
    visit.finalizedAt = new Date().toISOString();
  });
  res.json(present(result, list));
});

app.post('/api/visits/:id/reopen', async (req, res) => {
  const result = await update(req.params.id, visit => { visit.finalizedAt = null; });
  res.json(present(result, await getOptions()));
});

app.get('/api/visits/:id/export', async (req, res) => {
  const list = await getOptions();
  const view = present(await getVisit(req.params.id), list);
  res.attachment('survey-' + view.id + '.json').json({ schemaVersion: '2.0', visit: view, optionList: list });
});

app.use((req, res) => res.status(404).json({ error: 'not_found' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status) || 500;
  if (status >= 500 && status !== 502 && status !== 503) console.error('request failed:', error.code || error.name);
  res.status(status).json({ error: status >= 500 && status < 502 ? 'server_error' : error.type === 'entity.too.large' ? 'too_large' : error.message });
});

export async function initialize() {
  await mkdir(visitsDir, { recursive: true, mode: 0o700 });
  const list = await getOptions();
  for (const id of sampleIds) {
    if (await readJson(visitFile(id))) continue;
    const text = (await readFile(path.join(root, 'samples', id, 'transcript.txt'), 'utf8')).trim();
    const visit = newVisit({ id, title: 'Sample Home ' + id.at(-1), text, lang: 'en' });
    // Seeds use the offline matcher so startup never calls the network.
    const result = await app.locals.extract(text, list, { client: null, model: model(), store: null });
    applyRun(visit, result, 'full', text, list.fields.length, mergePicks({}, result.items, { from: 'text', at: new Date().toISOString() }));
    visit.optionSnapshot = list;
    await writeJson(visitFile(id), visit);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await initialize();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => console.log('Site survey extractor ready on port ' + port));
}
