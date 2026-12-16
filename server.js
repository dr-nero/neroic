import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import WebSocket, { WebSocketServer } from 'ws';
import sharp from 'sharp';
import { zipSync, strToU8 } from 'fflate';
import { fields, rankRooms, roomTypes, segments, slots } from './survey.js';
import { measurePixels, photoIssues } from './quality.js';
import { getSurveyProvider, transcribe, usablePhoto, wavFromAudio } from './providers.js';
import { detectAudioType } from './public/audio.js';
import { illustration } from './art.js';
import { floorPlan } from './plans.js';
import { sampleIds, scoreSamples, loadSample } from './samples.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const data = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const demoId = 'demo';
const twistId = 'twist';
const twistMemo = 'Homeowner memo: four of us live here. It is a single-family house. The heating is an old oil boiler in the basement. The roof is covered with slate. The main fuse is 63 amps.';
const isSample = id => sampleIds.includes(id);
const demoSlots = [['main_house_front', 'house'], ['heating_system', 'boiler'], ['electric_meter_equipment', 'meter']];
const demoTranscript = 'This is a detached house with 4 occupants. The current system is a gas boiler. Main fuse is 63 A. Annual heating consumption is 18500 kWh per year. Heat pump location: north garden wall.';
const provider = getSurveyProvider(process.env.LLM_PROVIDER);
const uuid = /^[a-f0-9-]{36}$/;
const maxPhotos = 10;
const language = lang => lang === 'de' ? 'de' : 'en';
const clean = (value, limit = 160) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const fail = (status, code) => { throw Object.assign(new Error(code), { status }); };
const folder = id => path.join(data, id);
const dataPath = id => path.join(folder(id), 'visit.json');
const queues = new Map();

function newVisit(address, lang, id = randomUUID()) {
  return { id, address, lang, createdAt: new Date().toISOString(), photos: [], transcript: '', transcriptSource: null,
    audio: null, roofFallback: null, plan: null, rooms: [], resolutions: {} };
}

async function getVisit(id) {
  if (id !== demoId && id !== twistId && !isSample(id) && !uuid.test(id)) fail(404, 'visit_not_found');
  try { return JSON.parse(await readFile(dataPath(id), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') fail(404, 'visit_not_found'); throw error; }
}

async function writeVisit(visit) {
  const temp = path.join(folder(visit.id), randomUUID() + '.tmp');
  await writeFile(temp, JSON.stringify(visit));
  await rename(temp, dataPath(visit.id));
}

// What the presenting device is looking at, so a second browser can follow it.
const screen = { rev: 0, seq: 0, view: null };

function update(id, handler) {
  const before = queues.get(id) || Promise.resolve();
  const result = before.catch(() => {}).then(async () => {
    const visit = await getVisit(id);
    await handler(visit);
    await writeVisit(visit);
    screen.rev += 1;
    return visit;
  });
  queues.set(id, result);
  return result.finally(() => { if (queues.get(id) === result) queues.delete(id); });
}

export async function processedImage(bytes, scale) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) fail(400, 'missing_image');
  try {
    const input = sharp(bytes, { limitInputPixels: 38_000_000, failOn: 'error' });
    const meta = await input.metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'avif'].includes(meta.format)) fail(400, 'unsupported_image');
    const { data: grey, info } = await input.clone().rotate().resize(96, 96, { fit: 'inside' })
      .flatten({ background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const issues = photoIssues(meta.width, meta.height, measurePixels(grey, info.width, info.height));
    const jpg = await input.rotate().resize(scale, scale, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 87 }).toBuffer();
    return { jpg, issues };
  } catch (error) {
    if (error.status) throw error;
    fail(400, 'invalid_image');
  }
}

// Pairs a transcript quote with the stretch of recorded audio it was spoken in.
const plain = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function clipFor(visit, quote) {
  const needle = plain(quote || '');
  if (needle.length < 4) return null;
  for (const recording of visit.recordings ?? []) {
    let text = '';
    const owner = [];
    recording.words.forEach(([word], index) => { for (const char of plain(word)) { text += char; owner.push(index); } });
    const at = text.indexOf(needle);
    if (at < 0) continue;
    const last = owner[at + needle.length - 1];
    return { file: 'memo-' + recording.id + '.wav', start: Math.max(0, recording.words[owner[at]][1] - .4),
      end: Math.min(recording.duration, (recording.words[last + 1]?.[1] ?? recording.duration) + .4) };
  }
  return null;
}

async function present(visit) {
  if (provider.pending?.(visit)) {
    visit = await update(visit.id, async draft => {
      if (provider.pending(draft)) await provider.enrich(draft, photo => readFile(path.join(folder(draft.id), photo.id + '.jpg')));
    });
  }
  const survey = await provider.extract(visit);
  if (visit.roofFallback && !visit.photos.some(photo => photo.slot === 'roof_overview' && usablePhoto(photo))) {
    survey.flags.push({ code: 'roof_manual_followup', slotId: 'roof_overview' });
  }
  if (visit.recordings?.length) {
    for (const item of Object.values(survey.items)) {
      for (const row of item.evidence) if (row.source === 'transcript') row.audio = clipFor(visit, row.quote);
    }
  }
  return { ...visit, survey, route: rankRooms(visit.rooms) };
}

export async function buildExport(visit) {
  const view = await present(visit);
  return {
    schemaVersion: '1.0',
    mapping: 'provisional-reonic-form-mapping',
    visitId: view.id,
    sandbox: view.id === demoId || view.id === twistId || isSample(view.id),
    address: view.address,
    language: view.lang,
    extractionProvider: view.survey.provider,
    segments: segments.map(([segmentId]) => ({
      segmentId,
      fields: fields.filter(field => field.segment === segmentId).map(field => ({
        fieldId: field.id, ...view.survey.items[field.id],
      })),
      attachments: slots.filter(slot => slot.segment === segmentId).map(slot => ({
        fieldId: slot.id,
        files: view.photos.filter(photo => photo.slot === slot.id).map(photo => ({
          photoId: photo.id, path: 'photos/' + photo.id + '.jpg', quality: photo.quality,
          source: photo.demo ? 'illustration' : 'site_photo',
        })),
      })),
    })),
    transcript: view.transcript ? { text: view.transcript, source: view.transcriptSource } : null,
    memo: view.audio ? { path: 'reference/memo.audio', mime: view.audio.type } : null,
    recordings: (view.recordings ?? []).map(row => ({ path: 'reference/memo-' + row.id + '.wav', seconds: row.duration })),
    roofReference: view.roofFallback ? { ...view.roofFallback, path: 'reference/roof-mock.svg' } : null,
    blueprint: view.plan ? { path: 'reference/blueprint.jpg', route: view.route } : null,
    conflicts: fields.filter(field => view.survey.items[field.id].status).map(field => {
      const { status, options, suggested, resolution, value } = view.survey.items[field.id];
      return { fieldId: field.id, status, options, suggested, resolution: resolution ?? null, value };
    }),
    flags: view.survey.flags,
  };
}

export const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Content-Security-Policy', "default-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '64kb' }));
const rawImage = express.raw({ type: 'application/octet-stream', limit: '15mb' });
const rawAudio = express.raw({ type: 'application/octet-stream', limit: '10mb' });

app.get('/health', (req, res) => res.json({ status: 'ok' }));
let benchmark;
app.get('/api/sample-evaluation', async (req, res) => {
  benchmark ??= scoreSamples(processedImage, provider).catch(error => { benchmark = undefined; throw error; });
  res.json(await benchmark);
});
app.get('/api/visits', async (req, res) => {
  const visitDirs = await readdir(data, { withFileTypes: true });
  const visits = await Promise.all(visitDirs.filter(row => row.isDirectory() && (row.name === demoId || row.name === twistId || isSample(row.name) || uuid.test(row.name)))
    .map(row => getVisit(row.name).catch(error => { if (error.status === 404) return null; throw error; })));
  res.json(visits.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ id, address, lang, createdAt }) => ({ id, address, lang, createdAt })));
});
app.post('/api/visits', async (req, res) => {
  const address = clean(req.body?.address);
  if (!address) fail(400, 'address_required');
  const visit = newVisit(address, language(req.body.lang));
  await mkdir(folder(visit.id));
  await writeVisit(visit);
  res.status(201).json(await present(visit));
});
app.get('/api/visits/:id', async (req, res) => res.json(await present(await getVisit(req.params.id))));
app.get('/api/visits/:id/media/:name', async (req, res) => {
  const visit = await getVisit(req.params.id);
  const name = req.params.name;
  if (name === 'blueprint.jpg' && visit.plan) return res.sendFile(path.join(folder(visit.id), name));
  if (name === 'roof-mock.svg' && visit.roofFallback) return res.type('svg').send(illustration('satellite'));
  if (visit.recordings?.some(row => name === 'memo-' + row.id + '.wav')) return res.type('audio/wav').sendFile(path.join(folder(visit.id), name));
  if (name === 'memo.audio' && visit.audio) return res.type(visit.audio.type).sendFile(path.join(folder(visit.id), name));
  if (!visit.photos.some(photo => name === photo.id + '.jpg')) fail(404, 'media_not_found');
  res.sendFile(path.join(folder(visit.id), name));
});
app.post('/api/visits/:id/photos/:slot', rawImage, async (req, res) => {
  const slot = req.params.slot;
  if (!slots.some(row => row.id === slot)) fail(404, 'slot_not_found');
  const { jpg, issues } = await processedImage(req.body, 1800);
  const result = await update(req.params.id, async visit => {
    if (visit.photos.filter(row => row.slot === slot).length >= maxPhotos) fail(409, 'slot_full');
    const id = randomUUID();
    await writeFile(path.join(folder(visit.id), id + '.jpg'), jpg);
    visit.photos.push({ id, slot, quality: issues, observation: '', demo: false });
  });
  res.status(201).json(await present(result));
});
app.delete('/api/visits/:id/photos/:photoId', async (req, res) => {
  const result = await update(req.params.id, async visit => {
    const photo = visit.photos.find(row => row.id === req.params.photoId);
    if (!photo) fail(404, 'media_not_found');
    visit.photos = visit.photos.filter(row => row.id !== photo.id);
    await rm(path.join(folder(visit.id), photo.id + '.jpg'), { force: true });
  });
  res.json(await present(result));
});
app.put('/api/visits/:id/photos/:photoId', async (req, res) => {
  const result = await update(req.params.id, visit => {
    const photo = visit.photos.find(row => row.id === req.params.photoId);
    if (!photo) fail(404, 'media_not_found');
    photo.observation = clean(req.body?.observation, 350);
  });
  res.json(await present(result));
});
app.get('/api/screen', (req, res) => res.set('Cache-Control', 'no-store').json(screen));
app.post('/api/screen', (req, res) => {
  const text = (value, max = 80) => typeof value === 'string' ? value.slice(0, max) : null;
  const body = req.body ?? {};
  screen.view = { visit: text(body.visit), step: text(body.step), slot: text(body.slot), field: text(body.field), segment: text(body.segment, 8),
    photo: text(body.photo), lang: body.lang === 'de' ? 'de' : 'en', live: text(body.live, 200), camera: body.camera === true, fresh: body.fresh === true };
  screen.seq += 1;
  res.json({ ok: true });
});
app.put('/api/visits/:id/transcript', async (req, res) => {
  const result = await update(req.params.id, visit => {
    visit.transcript = clean(req.body?.text, 12000);
    visit.transcriptSource = visit.transcript ? 'installer_notes' : null;
  });
  res.json(await present(result));
});
app.put('/api/visits/:id/resolutions/:fieldId', async (req, res) => {
  const value = clean(req.body?.value);
  const source = ['memo', 'photo', 'manual'].includes(req.body?.source) ? req.body.source : 'manual';
  const item = (await present(await getVisit(req.params.id))).survey.items[req.params.fieldId];
  if (!item || (!item.conflictKey && item.value)) fail(409, 'no_conflict');
  if (!value) fail(400, 'value_required');
  const result = await update(req.params.id, visit => {
    (visit.resolutions ??= {})[req.params.fieldId] = { value, source, key: item.conflictKey ?? 'manual', at: new Date().toISOString() };
  });
  res.json(await present(result));
});
app.delete('/api/visits/:id/resolutions/:fieldId', async (req, res) => {
  const result = await update(req.params.id, visit => { delete visit.resolutions?.[req.params.fieldId]; });
  res.json(await present(result));
});
app.post('/api/visits/:id/memo', rawAudio, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) fail(400, 'missing_audio');
  const type = detectAudioType(req.body, String(req.query.mime || ''), String(req.query.filename || ''));
  if (!type) fail(415, 'invalid_audio');
  await getVisit(req.params.id);
  let wav;
  try { wav = await wavFromAudio(req.body); }
  catch { fail(415, 'invalid_audio'); }
  console.log('memo upload:', type, 'claimed=' + String(req.query.mime || ''), 'bytes=' + req.body.length, 'wav_bytes=' + wav.length);
  const result = await transcribe(req.body, language(req.query.lang), { decode: () => wav });
  const visit = await update(req.params.id, async draft => {
    await writeFile(path.join(folder(draft.id), 'memo.audio'), req.body);
    draft.audio = { type, status: result.source, reason: result.reason ?? null, updatedAt: Date.now() };
    if (result.text) { draft.transcript = result.text; draft.transcriptSource = 'gradium'; }
  });
  res.json(await present(visit));
});
app.post('/api/visits/:id/roof-fallback', async (req, res) => {
  const result = await update(req.params.id, visit => {
    if (visit.photos.some(photo => photo.slot === 'roof_overview' && !photo.quality.length)) fail(409, 'roof_photo_exists');
    visit.roofFallback = { source: 'satellite_mock', verified: false, manualFollowUp: true };
  });
  res.json(await present(result));
});
app.post('/api/visits/:id/plan', rawImage, async (req, res) => {
  const { jpg } = await processedImage(req.body, 2000);
  const result = await update(req.params.id, async visit => {
    await writeFile(path.join(folder(visit.id), 'blueprint.jpg'), jpg);
    visit.plan = { uploadedAt: new Date().toISOString() };
    visit.rooms = [];
  });
  res.json(await present(result));
});
app.put('/api/visits/:id/rooms', async (req, res) => {
  const { rooms } = req.body || {};
  if (!Array.isArray(rooms) || rooms.length > 25 || rooms.some(room => !room || !Object.hasOwn(roomTypes, room.type) ||
    !clean(room.name, 55) || ![room.x, room.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
    !Number.isInteger(room.floor) || Math.abs(room.floor) > 12)) fail(400, 'invalid_rooms');
  const result = await update(req.params.id, visit => {
    if (!visit.plan) fail(409, 'upload_plan_first');
    visit.rooms = rooms.map(({ name, type, floor, x, y }) => ({ name: clean(name, 55), type, floor, x, y }));
  });
  res.json(await present(result));
});
app.get('/api/visits/:id/export', async (req, res) => {
  const visit = await getVisit(req.params.id);
  const payload = await buildExport(visit);
  if (req.query.format !== 'zip') return res.attachment('reonic-survey.json').json(payload);
  const archive = { 'reonic-survey.json': strToU8(JSON.stringify(payload, null, 2)) };
  for (const photo of visit.photos) archive['photos/' + photo.id + '.jpg'] = await readFile(path.join(folder(visit.id), photo.id + '.jpg'));
  if (visit.roofFallback) archive['reference/roof-mock.svg'] = strToU8(illustration('satellite'));
  if (visit.plan) archive['reference/blueprint.jpg'] = await readFile(path.join(folder(visit.id), 'blueprint.jpg'));
  for (const row of visit.recordings ?? []) archive['reference/memo-' + row.id + '.wav'] = await readFile(path.join(folder(visit.id), 'memo-' + row.id + '.wav'));
  if (visit.audio) archive['reference/memo.audio'] = await readFile(path.join(folder(visit.id), 'memo.audio'));
  res.attachment('reonic-survey.zip').send(Buffer.from(zipSync(archive, { level: 0 })));
});

app.get('/survey.js', (req, res) => res.sendFile(path.join(root, 'survey.js')));
app.get('/quality.js', (req, res) => res.sendFile(path.join(root, 'quality.js')));
app.use(express.static(path.join(root, 'public')));
app.use((req, res) => res.status(404).json({ error: 'not_found' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status) || 500;
  if (status >= 500) console.error('request failed:', error.code || error.name);
  res.status(status).json({ error: status >= 500 ? 'server_error' : error.type === 'entity.too.large' ? 'upload_too_large' : error.message });
});

async function mockPlan(visit, layout) {
  if (visit.plan || visit.rooms.length) return false;
  const { svg, rooms } = floorPlan(layout);
  await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(path.join(folder(visit.id), 'blueprint.jpg'));
  visit.plan = { uploadedAt: new Date().toISOString(), mock: true };
  visit.rooms = rooms;
  return true;
}

export async function initialize() {
  await mkdir(data, { recursive: true, mode: 0o700 });
  for (const id of sampleIds) {
    const existing = await getVisit(id).catch(error => { if (error.status === 404) return null; throw error; });
    if (existing) { if (await mockPlan(existing, id)) await writeVisit(existing); continue; }
    const sample = await loadSample(id, processedImage);
    const visit = newVisit('Sample Home ' + id.at(-1), 'en', id);
    visit.transcript = sample.transcript;
    visit.transcriptSource = 'sample';
    await mkdir(folder(id), { recursive: true });
    for (const { slot, issues, jpg } of sample.photos) {
      const photoId = randomUUID();
      await writeFile(path.join(folder(id), photoId + '.jpg'), jpg);
      visit.photos.push({ id: photoId, slot, quality: issues, observation: '', demo: false });
    }
    await mockPlan(visit, id);
    await writeVisit(visit);
  }
  const oldTwist = await getVisit(twistId).catch(error => { if (error.status === 404) return null; throw error; });
  if (oldTwist && await mockPlan(oldTwist, 'home-2')) await writeVisit(oldTwist);
  if (!oldTwist) {
    const sample = await loadSample('home-2', processedImage);
    const twist = newVisit('Twist home · memo vs photos', 'en', twistId);
    twist.transcript = twistMemo;
    twist.transcriptSource = 'sample';
    await mkdir(folder(twistId), { recursive: true });
    for (const { slot, issues, jpg } of sample.photos) {
      const photoId = randomUUID();
      await writeFile(path.join(folder(twistId), photoId + '.jpg'), jpg);
      twist.photos.push({ id: photoId, slot, quality: issues, observation: '', demo: false });
    }
    await mockPlan(twist, 'home-2');
    await writeVisit(twist);
  }
  const visit = await getVisit(demoId).catch(error => { if (error.status === 404) return null; throw error; });
  if (visit) { if (await mockPlan(visit, 'home-3')) await writeVisit(visit); return; }
  await mkdir(folder(demoId), { recursive: true });
  const demo = newVisit('Lindenweg 14, Berlin', 'en', demoId);
  demo.transcript = demoTranscript;
  demo.transcriptSource = 'demo';
  for (const [slot, art] of demoSlots) {
    const id = randomUUID();
    await sharp(Buffer.from(illustration(art))).jpeg().toFile(path.join(folder(demoId), id + '.jpg'));
    demo.photos.push({ id, slot, quality: [], observation: '', demo: true });
  }
  await mockPlan(demo, 'home-3');
  await writeVisit(demo);
}

function pcmWav(pcm, rate = 24_000) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

// Browser sends 24 kHz mono PCM16 frames; words stream back while the installer is still talking.
export function attachLive(server, { key = process.env.GRADIUM_API_KEY,
  connect = () => new WebSocket('wss://api.gradium.ai/api/speech/asr', { headers: { 'x-api-key': key } }) } = {}) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const id = url.pathname.match(/^\/api\/visits\/([^/]+)\/live$/)?.[1];
    let base;
    try { base = (await getVisit(id)).transcript.trim(); }
    catch { socket.destroy(); return; }
    sockets.handleUpgrade(req, socket, head, client => {
      const lang = language(url.searchParams.get('lang'));
      const chunks = [], words = [], marks = [], waiting = [];
      let bytes = 0, stopping = false, finished = false, timer, checkTimer, busy = false, dirty = false;
      const memo = text => [base, text].filter(Boolean).join('\n').slice(0, 12_000);
      const upstream = key ? connect() : null;
      const forward = message => {
        if (upstream?.readyState === 1) upstream.send(JSON.stringify(message));
        else if (upstream?.readyState === 0) waiting.push(message);
      };
      const tell = message => { if (client.readyState === 1) client.send(JSON.stringify(message)); };
      // While recording, each finished sentence is saved and re-checked against the photos, so conflicts surface mid-visit.
      const checkpoint = async () => {
        if (finished) return;
        if (busy) { dirty = true; return; }
        busy = true;
        dirty = false;
        try {
          const visit = await update(id, draft => { draft.transcript = memo(words.join(' ')); draft.transcriptSource = 'gradium'; });
          const view = await present(visit);
          if (!finished) tell({ type: 'visit', visit: view });
        } catch (error) { console.error('live checkpoint failed:', error.message); }
        busy = false;
        if (dirty) checkpoint();
      };
      const finish = async () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(checkTimer);
        if (upstream && upstream.readyState < 2) upstream.close();
        try {
          if (!bytes) return tell({ type: 'done', status: 'empty' });
          const wav = pcmWav(Buffer.concat(chunks));
          const result = words.length ? { text: words.join(' '), source: 'gradium' } : await transcribe(wav, lang, { key, decode: () => wav });
          console.log('live memo:', result.source, 'streamed_words=' + words.length, 'pcm_bytes=' + bytes);
          await update(id, async draft => {
            await writeFile(path.join(folder(draft.id), 'memo.audio'), wav);
            if (marks.length) {
              const clip = Date.now().toString(36);
              await writeFile(path.join(folder(draft.id), 'memo-' + clip + '.wav'), wav);
              draft.recordings = [...(draft.recordings ?? []), { id: clip, duration: bytes / 48_000, words: marks }].slice(-20);
            }
            draft.audio = { type: 'audio/wav', status: result.source, reason: result.reason ?? null, updatedAt: Date.now() };
            if (result.text) {
              draft.transcript = memo(result.text);
              draft.transcriptSource = 'gradium';
            }
          });
          tell({ type: 'done', status: result.source, reason: result.reason ?? null });
        } catch (error) {
          console.error('live memo failed:', error.message);
          tell({ type: 'done', status: 'failed' });
        } finally { client.close(); }
      };
      const stop = () => {
        if (stopping) return;
        stopping = true;
        if (upstream?.readyState === 1 && bytes) {
          forward({ type: 'end_of_stream' });
          timer = setTimeout(finish, 8000);
        } else finish();
      };
      upstream?.on('open', () => {
        upstream.send(JSON.stringify({ type: 'setup', model_name: 'default', input_format: 'pcm', json_config: JSON.stringify({ language: lang }) }));
        for (const message of waiting.splice(0)) upstream.send(JSON.stringify(message));
      });
      upstream?.on('message', raw => {
        let message;
        try { message = JSON.parse(raw); } catch { return; }
        if (message.type === 'text' && message.text) {
          words.push(message.text);
          marks.push([message.text, Number(message.start_s) || 0]);
          tell({ type: 'text', text: message.text });
          clearTimeout(checkTimer);
          checkTimer = setTimeout(checkpoint, /[.!?]$/.test(message.text) ? 250 : 2500);
        }
        if (message.type === 'end_of_stream') finish();
      });
      upstream?.on('error', error => console.error('live upstream:', error.message));
      upstream?.on('close', () => { if (stopping) finish(); });
      client.on('message', (payload, binary) => {
        if (!binary) return String(payload) === 'stop' && stop();
        if (stopping || bytes + payload.length > 24_000 * 2 * 180) return;
        chunks.push(payload);
        bytes += payload.length;
        forward({ type: 'audio', audio: payload.toString('base64') });
      });
      client.on('close', stop);
      client.on('error', stop);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await initialize();
  const port = Number(process.env.PORT || 3000);
  attachLive(app.listen(port, '0.0.0.0', () => console.log('Reonic Site Copilot ready on port ' + port)));
}
