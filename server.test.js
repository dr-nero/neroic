import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import sharp from 'sharp';
import { getSurveyProvider, transcribe } from './providers.js';
import { detectAudioType } from './public/audio.js';

let data, server, origin;
before(async () => {
  data = await mkdtemp(path.join(os.tmpdir(), 'reonic-test-'));
  process.env.DATA_DIR = data;
  delete process.env.GRADIUM_API_KEY;
  const { app, initialize } = await import('./server.js');
  await initialize();
  server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  origin = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  await new Promise(resolve => server?.close(resolve) ?? resolve());
  if (data) await rm(data, { recursive: true, force: true });
});

const request = (url, method = 'GET', value) => fetch(origin + url, {
  method, ...(value === undefined ? {} : Buffer.isBuffer(value)
    ? { headers: { 'content-type': 'application/octet-stream' }, body: value }
    : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }),
});

const image = async (width, height, pixel) => {
  const input = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) input.fill(pixel(i % width, Math.floor(i / width)), i * 3, i * 3 + 3);
  return sharp(input, { raw: { width, height, channels: 3 } }).png().toBuffer();
};

test('demo keeps illustration evidence separate from actual site photos', async () => {
  const visit = await (await request('/api/visits/demo')).json();
  assert.equal(visit.photos.length, 3);
  assert.equal(visit.survey.items.household_size.value, '4');
  assert.ok(visit.survey.flags.some(flag => flag.code === 'main_fuse_not_photographed'));
  const payload = await (await request('/api/visits/demo/export')).json();
  assert.equal(payload.sandbox, true);
  assert.equal(payload.segments[0].attachments[0].files[0].source, 'illustration');
});

test('sample homes are visit seeds and evaluation tracks disagreements without importing answers', async () => {
  const visits = await (await request('/api/visits')).json();
  assert.deepEqual(visits.filter(visit => visit.id.startsWith('home-')).map(visit => visit.id).sort(),
    ['home-1', 'home-2', 'home-3']);
  const sample = await (await request('/api/visits/home-1')).json();
  assert.equal(sample.transcriptSource, 'sample');
  assert.equal(sample.survey.items.roof_pitch.value, '28°');
  assert.equal(Object.hasOwn(sample, 'expected'), false);
  const report = await (await request('/api/sample-evaluation')).json();
  assert.equal(report.homes.length, 3);
  assert.equal(report.fields.total, 7);
  assert.equal(report.photos.total, 19);
  assert.ok(report.fields.correct > 0 && report.fields.correct < report.fields.total);
});

test('bilingual capture, quality flags, conflicting evidence, roof mock, room order, and ZIP hand-off', async () => {
  const created = await request('/api/visits', 'POST', { address: 'Testweg 12', lang: 'de' });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const url = '/api/visits/' + id;
  const dark = await image(100, 100, () => 8);
  const rejected = await (await request(url + '/photos/main_house_front', 'POST', dark)).json();
  assert.deepEqual(rejected.photos[0].quality, ['too_small', 'too_dark']);
  assert.ok(rejected.survey.flags.some(flag => flag.slotId === 'main_house_front'));
  const good = await image(800, 600, (x, y) => ((Math.floor(x / 29) + Math.floor(y / 23)) % 2 ? 200 : 60));
  const photo = await (await request(url + '/photos/main_fuse', 'POST', good)).json();
  assert.deepEqual(photo.photos[1].quality, []);
  assert.ok(!photo.survey.flags.some(flag => flag.code === 'main_fuse_not_photographed'));
  const memo = await (await request(url + '/transcript', 'PUT', { text: '3 Personen. Hauptsicherung ist 63 A.' })).json();
  assert.equal(memo.survey.items.household_size.value, '3');
  assert.equal(memo.survey.items.main_fuse_rating.evidence[0].quote, 'Hauptsicherung ist 63 A');
  const conflict = await (await request(url + '/photos/' + photo.photos[1].id, 'PUT', { observation: 'Hauptsicherung 35 A' })).json();
  assert.equal(conflict.survey.items.main_fuse_rating.value, null);
  assert.equal(conflict.survey.items.main_fuse_rating.evidence[1].photoId, photo.photos[1].id);
  assert.ok(conflict.survey.flags.some(flag => flag.code === 'conflict'));
  const roof = await (await request(url + '/roof-fallback', 'POST')).json();
  assert.equal(roof.roofFallback.verified, false);
  assert.ok(roof.survey.flags.some(flag => flag.code === 'roof_manual_followup'));
  assert.equal((await request(url + '/plan', 'POST', good)).status, 200);
  const rooms = [
    { name: 'Loft', type: 'loft', x: 0, y: 0, floor: 1 },
    { name: 'Utility', type: 'utility', x: 0.8, y: 0.8, floor: 0 },
    { name: 'Entry', type: 'entry', x: 0.2, y: 0.2, floor: 0 },
  ];
  const planned = await (await request(url + '/rooms', 'PUT', { rooms })).json();
  assert.deepEqual(planned.route.map(room => room.name), ['Entry', 'Utility', 'Loft']);
  const downloaded = await request(url + '/export?format=zip');
  const files = unzipSync(new Uint8Array(await downloaded.arrayBuffer()));
  const payload = JSON.parse(strFromU8(files['reonic-survey.json']));
  assert.equal(payload.language, 'de');
  assert.ok(files[payload.roofReference.path]);
  assert.ok(files[payload.blueprint.path]);
  assert.equal(Object.keys(files).filter(name => name.startsWith('photos/')).length, 2);
});

test('Gradium REST adapter uses language and preserves manual fallback without invented evidence', async () => {
  let called = false;
  const response = await transcribe(Buffer.from('audio'), 'de', {
    key: 'test-key', decode: async bytes => bytes,
    fetcher: async (url, options) => {
      called = true;
      assert.deepEqual(JSON.parse(new URL(url).searchParams.get('json_config')), { language: 'de' });
      assert.equal(options.headers['Content-Type'], 'audio/wav');
      return new Response('{"type":"text","text":"Vier Personen."}\n{"type":"end_text"}');
    },
  });
  assert.equal(called, true);
  assert.deepEqual(response, { text: 'Vier Personen.', source: 'gradium' });
  assert.deepEqual(await transcribe(Buffer.alloc(0), 'en', { key: '' }),
    { text: '', source: 'manual_required', reason: 'stt_not_configured' });
});

test('invalid memo uploads do not replace a playable recording or its metadata', async () => {
  const created = await (await request('/api/visits', 'POST', { address: 'Memo visit' })).json();
  const url = '/api/visits/' + created.id;
  const wav = Buffer.alloc(44 + 3200);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(3200, 40);
  const endpoint = (mime, filename) => url + '/memo?' + new URLSearchParams({ mime, filename });
  const accepted = await request(endpoint('', 'memo.wav'), 'POST', wav);
  assert.equal(accepted.status, 200);
  const audio = (await accepted.json()).audio;
  assert.equal(audio.type, 'audio/wav');
  assert.equal(detectAudioType(wav.subarray(0, 16), 'audio/x-wav', 'memo.WAV'), 'audio/wav');
  for (const [mime, filename, bytes] of [
    ['text/plain', 'memo.txt', Buffer.from('This is not audio')],
    ['audio/wav', 'memo.wav', Buffer.from('Fake WAV')],
    ['audio/wav', 'memo.txt', wav],
    ['audio/wav', 'memo.wav', wav.subarray(0, 16)],
  ]) {
    const rejected = await request(endpoint(mime, filename), 'POST', bytes);
    assert.equal(rejected.status, 415);
    assert.deepEqual(await rejected.json(), { error: 'invalid_audio' });
  }
  const stored = await request(url + '/media/memo.audio');
  assert.equal(stored.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), wav);
  assert.deepEqual((await (await request(url)).json()).audio, audio);
});

test('stub parses spoken English and German counts and fuse units, retaining evidence', async () => {
  const provider = getSurveyProvider();
  const extract = (transcript, photos = []) => provider.extract({ address: 'Test address', transcript, photos });
  const english = await extract('There are four occupants. The main fuse is 60 amps. Roof material: slate. Roof pitch: 32°.');
  const german = await extract('Hier wohnen fünf Personen. Es gibt eine 60 A Hauptsicherung.', [
    { id: 'fuse-photo', slot: 'main_fuse', quality: [], observation: 'Hauptsicherung 60 Ampere' },
  ]);
  for (const [result, count, quote] of [
    [english, '4', 'main fuse is 60 amps'],
    [german, '5', '60 A Hauptsicherung'],
  ]) {
    assert.equal(result.items.household_size.value, count);
    assert.equal(result.items.main_fuse_rating.value, '60 A');
    assert.equal(result.items.main_fuse_rating.evidence[0].quote, quote);
    assert.ok(!result.flags.some(flag => ['household_size', 'main_fuse_rating'].includes(flag.fieldId)));
  }
  assert.deepEqual(german.items.main_fuse_rating.evidence.map(evidence => evidence.source), ['transcript', 'photo_observation']);
  assert.equal(english.items.roof_material.value, 'slate');
  assert.equal(english.items.roof_pitch.value, '32°');
  for (const [words, noun] of [
    ['one two three four five six seven eight nine ten', 'occupants'],
    ['eins zwei drei vier fünf sechs sieben acht neun zehn', 'Personen'],
  ]) {
    for (const [index, word] of words.split(' ').entries()) {
      const result = await extract(word + ' ' + noun);
      assert.equal(result.items.household_size.value, String(index + 1), word);
    }
  }
  const invalidUnit = await extract('The main fuse is 60 amp-hours.');
  assert.equal(invalidUnit.items.main_fuse_rating.value, null);
});

test('homeowner memo that contradicts a photo is flagged, photo is suggested, and the installer decision sticks', async () => {
  const { assemble } = await import('./providers.js');
  const visit = { address: 'x', photos: [{ id: 'p1', slot: 'heating_system', quality: [],
    vision: { summary: 'Wall-mounted gas boiler', matchesSlot: true, facts: {} } }] };
  const claims = { heating_type: [
    { value: 'oil boiler', source: 'transcript', quote: 'old oil boiler', speaker: 'homeowner' },
    { value: 'gas boiler', source: 'photo_vision', photoId: 'p1', quote: 'Wall-mounted gas boiler' }] };
  const open = assemble(visit, claims, 'test');
  assert.equal(open.items.heating_type.value, null);
  assert.deepEqual(open.items.heating_type.suggested, { value: 'gas boiler', source: 'photo' });
  assert.ok(open.flags.some(flag => flag.code === 'conflict' && flag.fieldId === 'heating_type'));
  const resolutions = { heating_type: { value: 'gas boiler', source: 'photo', key: open.items.heating_type.conflictKey } };
  const done = assemble({ ...visit, resolutions }, claims, 'test');
  assert.equal(done.items.heating_type.value, 'gas boiler');
  assert.ok(!done.flags.some(flag => flag.code === 'conflict'));
  claims.heating_type[0].value = 'heat pump';
  assert.equal(assemble({ ...visit, resolutions }, claims, 'test').items.heating_type.status, 'conflict');
});

test('live memo streams words to the browser while recording and appends them to the transcript', async () => {
  const { attachLive } = await import('./server.js');
  const { default: WebSocket } = await import('ws');
  const { EventEmitter } = await import('node:events');
  const upstream = Object.assign(new EventEmitter(), { readyState: 1, close() { this.readyState = 3; }, send(raw) {
    const { type } = JSON.parse(raw);
    if (type === 'audio') this.emit('message', JSON.stringify({ type: 'text', text: 'sixty amps' }));
    if (type === 'end_of_stream') this.emit('message', JSON.stringify({ type: 'end_of_stream' }));
  } });
  attachLive(server, { key: 'test', connect: () => upstream });
  const visit = await (await request('/api/visits', 'POST', { address: 'Live Lane 1', lang: 'en' })).json();
  const socket = new WebSocket(origin.replace('http', 'ws') + '/api/visits/' + visit.id + '/live?lang=en');
  const seen = [];
  await new Promise((resolve, reject) => {
    socket.on('open', () => { socket.send(Buffer.alloc(4800)); socket.send('stop'); });
    socket.on('message', raw => seen.push(JSON.parse(raw).type));
    socket.on('close', resolve);
    socket.on('error', reject);
  });
  assert.deepEqual(seen, ['text', 'done']);
  const saved = await (await request('/api/visits/' + visit.id)).json();
  assert.equal(saved.transcript, 'sixty amps');
  assert.equal(saved.audio.status, 'gradium');
});

test('spoken photo intent maps to the matching photo step in English and German', async () => {
  const { spokenSlot } = await import('./public/guide.js');
  assert.equal(spokenSlot("okay let's take a photo of the roof"), 'roof_overview');
  assert.equal(spokenSlot('now the main fuse'), 'main_fuse');
  assert.equal(spokenSlot('next a picture of the heat pump location'), 'heat_pump_location');
  assert.equal(spokenSlot('Jetzt mache ich ein Foto vom Zählerschrank'), 'electric_meter_equipment');
  assert.equal(spokenSlot('Als nächstes der Dachboden'), 'loft_access');
  assert.equal(spokenSlot('the roof is covered with slate'), null);
  assert.equal(spokenSlot("let's take a photo of the roof and the fuse", ' and the fuse'), 'main_fuse');
  const { wantsPhoto } = await import('./public/guide.js');
  assert.equal(wantsPhoto('now the roof here is plastic'), false);
  assert.equal(wantsPhoto('Jetzt ein Foto vom Dach'), true);
});
