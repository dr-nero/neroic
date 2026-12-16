import { fields, roomTypes, segments, slots } from '/survey.js';
import { measurePixels, photoIssues } from '/quality.js';
import { audioAccept, detectAudioType } from '/audio.js';
import { copy } from './copy.js';
import { spokenSlot, wantsPhoto } from './guide.js';

const app = document.querySelector('#app');
const top = document.querySelector('#top');
const notice = document.querySelector('#notice');
let lang = localStorage.getItem('lang') === 'de' ? 'de' : 'en';
let current, visits = [], evaluation, step = 'review', slotId, photoSel, reviewField, segment = '1.1', fresh = false, drawer = false, expanded;
let stream, recorder, liveText = '', liveMark = 0, followTimer, guide = true, camera, recordingTimer, consent = false;
let pending = false, toastTimer;
const t = key => copy[key]?.[lang === 'de' ? 1 : 0] ?? copy.unavailable[lang === 'de' ? 1 : 0];
const label = pair => pair[lang === 'de' ? 1 : 0];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const base = id => '/api/visits/' + encodeURIComponent(id ?? current.id);
const media = name => base() + '/media/' + name;
const btn = (action, caption, cls = '', data = '') => '<button type="button" class="action ' + cls + '" data-action="' + action + '" ' + data + '>' + esc(caption) + '</button>';
const issuesText = issues => issues.map(t).join(', ');
const isSample = id => /^home-[1-3]$/.test(id);
const visitName = row => isSample(row.id) ? t('sample') + ' ' + row.id.at(-1) : row.address;

// Open the app with ?watch on a second screen to follow the device that is doing the visit.
const watch = new URLSearchParams(location.search).has('watch');
let remote = null, sent = '', sending = false, seen = '';
function publish() {
  if (watch || sending) return;
  const view = { visit: current?.id ?? null, step, slot: slotId ?? null, field: reviewField ?? null, segment, photo: photoSel ?? null, lang,
    live: recorder ? liveText.trim().slice(-160) : null, camera: Boolean(camera), fresh };
  const body = JSON.stringify(view);
  if (body === sent) return;
  sent = body;
  sending = true;
  fetch('/api/screen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => { sent = ''; })
    .finally(() => { sending = false; setTimeout(publish, 150); });
}
async function mirror() {
  try {
    const data = await (await fetch('/api/screen', { cache: 'no-store' })).json();
    const view = data.view;
    const mark = data.rev + ':' + data.seq;
    if (view?.visit && mark !== seen && !pending) {
      const stale = !current || current.id !== view.visit || remote?.rev !== data.rev;
      if (stale) current = await api(base(view.visit));
      seen = mark;
      remote = { ...view, rev: data.rev };
      lang = view.lang;
      fresh = false;
      go(view.step, { slot: view.slot ?? undefined, field: view.field ?? undefined, segment: view.segment ?? undefined });
      photoSel = view.photo;
      render();
    }
  } catch { /* keep the last view and try again */ }
  setTimeout(mirror, 600);
}

async function api(url, { method = 'GET', json, bytes } = {}) {
  const options = { method };
  if (json !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(json);
  }
  if (bytes) {
    options.headers = { 'Content-Type': 'application/octet-stream' };
    options.body = bytes;
  }
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function message(text) {
  clearTimeout(toastTimer);
  notice.textContent = text;
  toastTimer = setTimeout(() => { notice.textContent = ''; }, 5500);
}

const openCodes = ['conflict', 'required_field_missing', 'required_photo_missing', 'main_fuse_not_photographed', 'photo_content_mismatch'];
const icons = { done: '✓', flag: '!', part: '◐', todo: '' };
const usable = photo => !photo.quality.length && photo.vision?.matchesSlot !== false;
const slotPhotos = id => current.photos.filter(photo => photo.slot === id);
const slotFlags = id => current.survey.flags.filter(flag => flag.slotId === id && openCodes.includes(flag.code));
const roofMock = slot => slot.id === 'roof_overview' && current.roofFallback && !slotPhotos(slot.id).some(usable);
function slotState(slot) {
  const photos = slotPhotos(slot.id);
  if (slotFlags(slot.id).length || (photos.length && !photos.some(usable))) return 'flag';
  return photos.length ? 'done' : roofMock(slot) ? 'part' : 'todo';
}
const reviewItems = () => fields.filter(field => {
  const item = current.survey.items[field.id];
  return item.status || item.manual || (field.required && !item.value);
});
const bar = document.querySelector('#status');
const known = new Set();
let knownVisit, alarm = false;
function statusBar(list) {
  if (!current || fresh) {
    bar.innerHTML = ''; bar.innerHTML = ''; return; }
  const parts = [Boolean(current.transcript.trim()), ...slots.map(slot => ['done', 'part'].includes(slotState(slot))),
    ...fields.map(field => Boolean(current.survey.items[field.id].value))];
  const done = parts.filter(Boolean).length;
  const clashes = fields.filter(field => current.survey.items[field.id].status === 'conflict');
  const key = field => field.id + '|' + current.survey.items[field.id].conflictKey;
  if (knownVisit !== current.id) { knownVisit = current.id; known.clear(); alarm = false; clashes.forEach(field => known.add(key(field))); }
  const added = clashes.filter(field => !known.has(key(field)));
  known.clear();
  clashes.forEach(field => known.add(key(field)));
  if (added.length) { alarm = true; navigator.vibrate?.([120, 80, 120]); }
  if (!clashes.length || step === 'review') alarm = false;
  const first = added[0] ?? clashes[0];
  const open = unresolved(list);
  bar.innerHTML = '<div class="status"><div class="progress" title="' + t('progressHelp') + '"><strong>' + done + ' ' + t('of') + ' ' + parts.length +
    '</strong><progress max="' + parts.length + '" value="' + done + '"></progress></div>' +
    (first ? '<button type="button" class="alert ' + (alarm ? 'ring' : '') + '" role="alert" data-action="step" data-step="review" data-field="' + first.id +
      '">⚠ <span><b>' + t('conflict') + '</b> ' + esc(label(first.title)) + (clashes.length > 1 ? ' +' + (clashes.length - 1) : '') + '</span></button>'
      : '<span class="calm">✓ ' + t('noClash') + '</span>') +
    '<button type="button" class="ready ' + (open ? '' : 'ok') + '" data-action="step" data-step="handoff">' +
    (open ? '<b>' + open + '</b> ' + t('unresolved') : '✓ ' + t('readyExport')) + ' →</button></div>';
}
const itemOpen = field => !current.survey.items[field.id].value;
function rooms() {
  return [...new Set([...current.route.map(room => room.type), ...Object.keys(roomTypes)])].map(type => ({ type,
    name: current.route.find(room => room.type === type)?.name ?? label(roomTypes[type]), slots: slots.filter(slot => slot.room === type) }));
}
function steps() {
  const list = [...rooms().map(room => {
      const states = room.slots.map(slotState);
      const open = states.filter(state => state === 'flag').length;
      const taken = states.filter(state => state !== 'todo').length;
      return { id: 'room:' + room.type, title: room.name, sub: taken + '/' + states.length + ' ' + t('photosWord'), open,
        state: open ? 'flag' : taken === states.length ? 'done' : taken ? 'part' : 'todo' };
    })];
  const open = reviewItems().filter(itemOpen).length;
  list.push({ id: 'review', title: t('stepReview'), open, state: open ? 'flag' : 'done' });
  list.push({ id: 'handoff', title: t('handoff'), state: unresolved(list) ? 'todo' : 'done' });
  return list;
}
const unresolved = (list = steps()) => list.reduce((sum, row) => sum + (row.open ?? 0), 0);

function go(id, target = {}) {
  step = expanded = id;
  photoSel = null;
  closeCamera();
  if (target.segment) segment = target.segment;
  if (id.startsWith('room:')) {
    const rows = rooms().find(room => room.type === id.slice(5)).slots;
    slotId = target.slot ?? (rows.find(slot => slotState(slot) === 'flag') ?? rows.find(slot => slotState(slot) === 'todo') ?? rows[0]).id;
  }
  if (id === 'review') reviewField = target.field ?? reviewItems().find(itemOpen)?.id ?? null;
}
// Opens the visit on the first thing that still needs the installer.
function focus() {
  const list = steps();
  go((list.find(row => row.open) ?? (current.photos.length ? list.at(-1) : list[0])).id);
}
function nextTarget() {
  const list = steps();
  if (step.startsWith('room:')) {
    const rows = rooms().find(room => room.type === step.slice(5)).slots;
    const slot = rows.slice(rows.findIndex(row => row.id === slotId) + 1).find(row => slotState(row) !== 'done');
    if (slot) return { step, slot: slot.id, title: label(slot.title) };
  }
  if (step === 'review') {
    const rows = reviewItems();
    const field = rows.slice(rows.findIndex(row => row.id === reviewField) + 1).find(itemOpen) ?? rows.find(row => itemOpen(row) && row.id !== reviewField);
    if (field) return { step, field: field.id, title: label(field.title) };
  }
  const row = list[list.findIndex(item => item.id === step) + 1];
  return row && { step: row.id, title: row.title };
}

function closeCamera() {
  camera?.stream.getTracks().forEach(track => track.stop());
  camera = null;
}
async function openCamera(slot) {
  closeCamera();
  try {
    camera = { slot, stream: await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } }) };
  } catch { message(t('noCamera')); }
  render();
}
function shutter() {
  const video = document.querySelector('#viewfinder');
  if (!video?.videoWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const { slot } = camera;
  closeCamera();
  canvas.toBlob(blob => previewPhoto(new File([blob], 'camera.jpg', { type: 'image/jpeg' }), slot), 'image/jpeg', 0.92);
}
// Guided mode: jump to the step the installer is talking about; open the camera only when a photo is asked for.
function follow() {
  followTimer = null;
  if (!guide || !recorder || pending) return;
  const fresh = liveText.slice(liveMark);
  const id = spokenSlot(liveText.split(/\s+/).slice(-25).join(' '), fresh);
  if (!id) return;
  liveMark = liveText.length;
  const slot = slots.find(row => row.id === id);
  const shoot = wantsPhoto(fresh) || wantsPhoto(liveText.split(/\s+/).slice(-8).join(' '));
  if (step !== 'room:' + slot.room || slotId !== id || (shoot && !camera)) {
    const keep = camera?.slot === id;
    if (!keep) go('room:' + slot.room, { slot: id });
    drawer = false;
    message(t('guided') + ' ' + label(slot.title));
    if (shoot && !keep) openCamera(id); else render();
  }
}
// A spoken fact was checked against the photos mid-recording: attach it to its step and show it.
const stamp = item => JSON.stringify([item.value, item.status, item.options?.map(row => row.value), item.evidence.map(row => row.quote)]);
function heard(visit) {
  if (!current || current.id !== visit.id || pending) return;
  const before = current.survey.items;
  const changed = fields.filter(field => stamp(before[field.id]) !== stamp(visit.survey.items[field.id]));
  current = visit;
  const field = changed.find(row => visit.survey.items[row.id].status === 'conflict') ?? changed.at(-1);
  if (field) {
    const item = visit.survey.items[field.id];
    const old = before[field.id].evidence.map(row => row.quote);
    const said = item.evidence.find(row => !row.photoId && !old.includes(row.quote))?.value ?? item.value;
    message(t('noted') + ' ' + label(field.title) + (said ? ' · ' + said : ''));
    if (guide && !camera && step !== 'review') {
      if (field.slot) go('room:' + field.room, { slot: field.slot });
      else go('room:' + field.room);
      drawer = false;
    }
  }
  render();
}

function conflictBox(field, item) {
  if (item.status === 'resolved') return '<div class="conflict done"><span class="pill">✓ ' + t('resolvedBy') + ' · ' +
    t('opt_' + item.resolution.source) + '</span>' + btn('reopen', t('reopen'), 'ghost mini', 'data-field="' + field.id + '"') + '</div>';
  return '<div class="conflict"><strong>⚠ ' + t('conflictTitle') + '</strong>' + item.options.map(option => {
    const suggested = option.value === item.suggested.value;
    return '<div class="option ' + (suggested ? 'suggested' : '') + '"><div><small>' + t('opt_' + option.source) +
      (copy['speaker_' + option.speaker] && option.source === 'memo' ? ' (' + t('speaker_' + option.speaker) + ')' : '') +
      (suggested ? ' · <b>' + t('suggestedTag') + '</b>' : '') + '</small><p><b>' + esc(option.value) + '</b></p><p class="evidence clamp">“' +
      esc(option.quote) + '”</p>' + (suggested ? '<p class="evidence">' + t('why_' + item.suggested.source) + '</p>' : '') + '</div><div class="actions">' +
      (option.photoId ? btn('photo-detail', t('evidence'), 'ghost mini', 'data-photo="' + option.photoId + '"') : '') +
      btn('resolve', t('useThis'), suggested ? 'mini' : 'outline mini', 'data-field="' + field.id + '" data-source="' + option.source +
        '" data-value="' + esc(option.value) + '"') + '</div></div>';
  }).join('') + valueForm(field) + '</div>';
}
const valueForm = field => '<form class="inline-form" data-form="resolve" data-field="' + field.id + '"><input name="value" maxlength="160" required aria-label="' +
  t('otherValue') + '" placeholder="' + t(current.survey.items[field.id].status ? 'otherValue' : 'enterValue') +
  '"><button class="action outline mini">' + t('confirm') + '</button></form>';

function fieldLine(field) {
  const item = current.survey.items[field.id];
  const quote = item.evidence[0];
  return '<div class="field-row"><div class="row"><h3>' + esc(label(field.title)) + (field.required ? ' *' : '') + '</h3>' +
    (item.status === 'conflict' ? btn('step', '⚠ ' + t('resolve'), 'mini warn', 'data-step="review" data-field="' + field.id + '"')
      : item.confidence !== null ? '<span class="pill" title="' + t('confidence') + '">' + Math.round(item.confidence * 100) + '%</span>'
      : field.required ? btn('step', t('noValue'), 'mini warn', 'data-step="review" data-field="' + field.id + '"') : '') + '</div>' +
    '<p class="' + (item.value ? '' : 'muted') + '">' + esc(item.value ?? t(item.status === 'conflict' ? 'conflict' : 'noValue')) + '</p>' +
    (item.status === 'conflict' ? item.options.map(row => '<p class="evidence claim"><b>' + t('opt_' + row.source) + ':</b> ' + esc(row.value) +
        (row.quote ? ' · “' + esc(row.quote) + '”' : '') + '</p>').join('')
      : item.status === 'resolved' ? '<p class="evidence">✓ ' + t('resolvedBy') + ' · ' + t('opt_' + item.resolution.source) + '</p>'
      : quote && item.status !== 'conflict' ? '<p class="evidence clamp">' + t('source_' + quote.source) + ': “' + esc(quote.quote) + '”' + '</p>' +
      (item.evidence.some(row => row.photoId) ? '<div>' + btn('photo-detail', t('evidence'), 'ghost mini', 'data-photo="' +
        item.evidence.find(row => row.photoId).photoId + '"') + '</div>' : '') : '') + '</div>';
}
const chip = (action, id, state, title, active) => '<button type="button" class="chip ' + state + (active ? ' active' : '') + '" data-action="' + action +
  '" data-id="' + id + '" aria-current="' + (active ? 'true' : 'false') + '"><span class="tick">' + icons[state] + '</span>' + esc(title) + '</button>';

function roomView(type) {
  const room = rooms().find(row => row.type === type);
  const slot = room.slots.find(row => row.id === slotId) ?? room.slots[0];
  const photos = slotPhotos(slot.id);
  const photo = photos.find(row => row.id === photoSel) ?? photos.at(-1);
  const flags = slotFlags(slot.id).filter(flag => flag.code !== 'photo_content_mismatch');
  return '<div class="chips">' + room.slots.map(row => chip('slot', row.id, slotState(row), label(row.title) + (row.required ? ' *' : ''), row === slot)).join('') +
    '</div><div class="split"><div class="pane">' +
    (camera?.slot === slot.id ? '<div class="shot"><video id="viewfinder" autoplay playsinline muted></video></div>' +
      '<div class="actions">' + btn('shutter', '◉ ' + t('shutter'), '') + btn('close-camera', t('close'), 'outline') + '</div></div><aside class="pane evidence-pane"><h3>' +
      t('evidenceTitle') + '</h3><p class="muted">' + t('noEvidence') + '</p>' + fields.filter(field => field.slot === slot.id).map(fieldLine).join('') + '</aside></div>' :
    (photo ? '<button type="button" class="shot ' + (usable(photo) ? '' : 'bad') + '" data-action="photo-detail" data-photo="' + photo.id + '" aria-label="' +
      t('detail') + '"><img alt="' + esc(label(slot.title)) + '" src="' + media(photo.id + '.jpg') + '"></button>' +
      (photos.length > 1 ? '<div class="thumbs">' + photos.map(row => '<button type="button" class="thumb ' + (usable(row) ? '' : 'bad') +
        (row === photo ? ' active' : '') + '" data-action="select-photo" data-photo="' + row.id + '"><img alt="" src="' + media(row.id + '.jpg') + '"></button>').join('') + '</div>' : '')
      : roofMock(slot) ? '<div class="shot"><img alt="" src="' + media('roof-mock.svg') + '"></div>'
      : '<div class="drop"><strong>' + esc(label(slot.title)) + '</strong><span>' + t('empty') + '</span></div>') +
    '<div class="actions">' + (photos.length < 10 ? btn('pick-photo', '◉ ' + t(photo ? 'another' : 'take'), '', 'data-slot="' + slot.id + '" data-camera="true"') +
      btn('pick-photo', t('upload'), 'outline', 'data-slot="' + slot.id + '"') : '') +
    (photo ? btn('photo-detail', t('detail'), 'ghost', 'data-photo="' + photo.id + '"') : '') +
    (slot.id === 'roof_overview' && !photos.some(usable) && !current.roofFallback ? btn('roof-fallback', t('roof') + ' ' + t('useMock'), 'outline') : '') +
    '</div></div><aside class="pane evidence-pane"><h3>' + t('evidenceTitle') + '</h3>' +
    (photo ? (photo.quality.length ? '<p class="notice">⚠ ' + t('retake') + ' · ' + esc(issuesText(photo.quality)) + '</p>' : '<p class="inline-info">✓ ' + t('qualityOk') + '</p>') +
      (photo.vision?.matchesSlot === false ? '<p class="notice">⚠ ' + t('photo_content_mismatch') + '</p>' : '') +
      (photo.vision?.summary ? '<p class="evidence"><b>' + t('source_photo_vision') + ':</b> ' + esc(photo.vision.summary) + '</p>' : '') +
      (photo.observation ? '<p class="evidence"><b>' + t('source_photo_observation') + ':</b> ' + esc(photo.observation) + '</p>' : '') +
      (photo.demo ? '<p class="evidence">' + t('illustration') + '</p>' : '') : '') +
    (roofMock(slot) ? '<p class="notice">' + t('roofNote') + '</p>' : '') +
    flags.map(flag => '<p class="notice">⚠ ' + t(flag.code) + '</p>').join('') +
    (!photo && !flags.length && !roofMock(slot) ? '<p class="muted">' + t('noEvidence') + '</p>' : '') +
    fields.filter(field => field.slot === slot.id).map(fieldLine).join('') + '</aside></div>');
}

const clipPlayer = new Audio();
let clipEnd = 0;
clipPlayer.addEventListener('timeupdate', () => { if (clipPlayer.currentTime >= clipEnd) clipPlayer.pause(); });
function playClip({ file, start, end }) {
  const play = () => { clipPlayer.currentTime = Number(start); clipEnd = Number(end); clipPlayer.play().catch(() => message(t('noAudio'))); };
  if (clipPlayer.dataset.file === file && clipPlayer.readyState) return play();
  clipPlayer.dataset.file = file;
  clipPlayer.src = media(file);
  clipPlayer.addEventListener('loadedmetadata', play, { once: true });
}
const fieldStep = field => {
  const room = rooms().find(row => row.type === field.room);
  const slot = slots.find(row => row.id === field.slot);
  return { step: 'room:' + field.room, slot: slot?.id, title: room.name + (slot ? ' · ' + label(slot.title) : '') };
};

// Lives behind the record button: the full transcript and every statement the copilot took from it, tied to its visit step.
function memoView() {
  const heard = fields.flatMap(field => current.survey.items[field.id].evidence.filter(row => row.source === 'transcript').map(row => ({ field, row })));
  return '<div class="split"><div class="pane"><label class="consent"><span><input type="checkbox" id="consent" ' + (consent ? 'checked' : '') + '> ' +
    t('consent') + '</span></label><div class="actions">' + btn('record', recorder ? '■ ' + t('stop') : '● ' + t('record'), recorder ? 'dark' : '', consent || recorder ? '' : 'disabled') +
    btn('pick-audio', t('audioUpload'), 'outline', consent && !recorder ? '' : 'disabled') + '</div>' +
    (current.audio ? '<audio controls src="' + media('memo.audio?v=' + (current.audio.updatedAt ?? '1')) + '"></audio>' : '') +
    (current.audio?.status === 'manual_required' ? '<p class="notice">' + t(current.audio.reason === 'no_speech_detected' ? 'noSpeech' : 'speechFallback') + '</p>' : '') +
    '<form class="grow" data-form="notes"><label class="grow">' + t('transcriptFull') + '<textarea name="text" maxlength="12000">' + esc(current.transcript) +
    '</textarea></label><div>' + '<button class="action outline">' + t('save') + '</button></div></form></div><aside class="pane evidence-pane"><h3>' +
    t('heard') + ' · ' + heard.length + '</h3>' + (heard.length ? heard.map(({ field, row }) => {
      const item = current.survey.items[field.id];
      const target = fieldStep(field);
      return '<div class="field-row heard"><div class="row"><h3>' + esc(label(field.title)) + '</h3><span class="pill ' + (item.status === 'conflict' ? 'warn' : '') +
        '">' + esc(row.value ?? item.value ?? '') + (item.status === 'conflict' ? ' · ⚠' : '') + '</span></div><p class="evidence">“' + esc(row.quote) + '”</p><div class="actions">' +
        (row.audio ? btn('play-clip', '▶ ' + Math.max(1, Math.round(row.audio.end - row.audio.start)) + ' s', 'outline mini',
          'data-file="' + row.audio.file + '" data-start="' + row.audio.start + '" data-end="' + row.audio.end + '"') : '') +
        btn('step', '→ ' + target.title, 'ghost mini', 'data-step="' + target.step + '"' + (target.slot ? ' data-slot="' + target.slot + '"' : '')) + '</div></div>';
    }).join('') : '<p class="muted">' + t('noEvidence') + '</p>') + '</aside></div>';
}

function reviewView() {
  const rows = reviewItems();
  if (!rows.length) return '<div class="center"><span class="big">✓</span><h3>' + t('allClear') + '</h3></div>';
  const field = rows.find(row => row.id === reviewField) ?? rows.find(itemOpen) ?? rows[0];
  const item = current.survey.items[field.id];
  const slot = slots.find(row => row.id === field.slot);
  reviewField = field.id;
  return '<div class="chips">' + rows.map(row => chip('review-item', row.id, itemOpen(row) ? 'flag' : 'done', label(row.title), row === field)).join('') +
    '</div><div class="pane review"><div class="row"><h3>' + esc(label(field.title)) + (field.required ? ' *' : '') + '</h3><span class="pill ' +
    (item.value ? '' : 'warn') + '">' + esc(item.value ?? t(item.status === 'conflict' ? 'conflict' : 'required_field_missing')) + '</span></div>' +
    (item.status ? conflictBox(field, item)
      : item.manual ? '<div class="conflict done"><span class="pill">✓ ' + t('opt_manual') + '</span>' + btn('reopen', t('reopen'), 'ghost mini', 'data-field="' + field.id + '"') + '</div>'
      : '<div class="conflict"><strong>⚠ ' + t('missingHelp') + '</strong><div class="actions">' +
        (slot ? btn('step', '◉ ' + t('toPhoto') + ': ' + label(slot.title), 'mini', 'data-step="room:' + slot.room + '" data-slot="' + slot.id + '"') : '') +
        btn('step', t('toMemo'), 'outline mini', 'data-step="memo"') + '</div>' + valueForm(field) + '</div>') + '</div>';
}

function planView() {
  return '<div class="split"><div class="pane"><p class="muted">' + t('planSub') + '</p>' + (current.plan?.mock ? '<p class="notice">' + t('planMock') + '</p>' : '') +
    (current.plan ? '<div class="map"><button type="button" data-action="map-pin" aria-label="' +
      t('planPreview') + '"><img alt="' + t('planPreview') + '" src="' + media('blueprint.jpg?v=' + Date.parse(current.plan.uploadedAt)) + '"></button>' +
      '<svg class="pins" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline points="' + current.route.map(room => room.x * 100 + ',' + room.y * 100).join(' ') + '" vector-effect="non-scaling-stroke"/>' +
      current.route.map((room, i) => '<circle cx="' + (room.x * 100) + '" cy="' + (room.y * 100) + '" r="2.2" vector-effect="non-scaling-stroke"/>' +
        '<text x="' + (room.x * 100) + '" y="' + (room.y * 100) + '" dominant-baseline="middle" text-anchor="middle">' + (i + 1) + '</text>').join('') +
      '</svg></div><form class="plan-form" data-form="room"><label>' + t('room') + '<input name="name" maxlength="55" required></label><label>' +
      t('type') + '<select name="type">' + Object.entries(roomTypes).map(([id, names]) => '<option value="' + id + '">' + label(names) + '</option>').join('') +
      '</select></label><label>' + t('level') + '<input name="floor" type="number" min="-12" max="12" value="0" required></label><label>' +
      t('left') + '<input name="x" type="number" min="0" max="100" value="50" required></label><label>' + t('down') +
      '<input name="y" type="number" min="0" max="100" value="50" required></label><button class="action">' + t('addRoom') + '</button></form>'
      : '<div class="drop"><strong>' + t('planTitle') + '</strong><span>' + t('optional') + '</span></div>') +
    '<div class="actions">' + btn('pick-plan', current.plan ? t('replacePlan') : t('addPlan'), current.plan ? 'outline' : '') + '</div></div>' +
    '<aside class="pane evidence-pane"><h3>' + t('routeOrder') + '</h3>' +
    (current.route.length ? '<ol class="route">' + current.route.map((room, i) => {
      const idx = current.rooms.findIndex(item => item.name === room.name && item.type === room.type && item.x === room.x && item.y === room.y && item.floor === room.floor);
      return '<li><span class="pin-label">' + (i + 1) + '</span><div><strong>' + esc(room.name) + '</strong><br><small>' +
        label(roomTypes[room.type]) + ' · ' + t('level') + ' ' + room.floor + '</small></div>' +
        btn('remove-room', t('remove'), 'ghost mini', 'data-index="' + idx + '"') + '</li>';
    }).join('') + '</ol>' : '<p class="muted">' + t(current.plan ? 'planHelp' : 'align') + '</p>') + '</aside></div>';
}

function handoffView() {
  const open = unresolved();
  const items = current.survey.items;
  const tile = (value, name, warn) => '<div class="tile ' + (warn ? 'warn' : '') + '"><strong>' + value + '</strong><span>' + name + '</span></div>';
  const decided = fields.filter(field => items[field.id].status === 'resolved' || items[field.id].manual).length;
  return '<div class="export-head"><div class="tiles">' +
    tile(fields.filter(field => items[field.id].value).length + '/' + fields.length, t('tileFields')) +
    tile(current.photos.filter(usable).length + '/' + current.photos.length, t('tilePhotos')) +
    tile(current.transcript.trim() ? '✓' : '–', t('memo')) + tile(current.plan ? '✓' : '–', t('plan')) +
    tile(decided, t('tileDecisions')) + tile(open, t('unresolved'), open) +
    (isSample(current.id) && evaluation ? '<div class="tile" title="' + t('benchmarkScope') + '"><strong>' + evaluation.fields.correct + '/' + evaluation.fields.total +
      '</strong><span>' + t('benchmark') + '</span></div>' : '') + '</div><div class="actions"><a class="action" href="' +
    base() + '/export?format=zip">' + t('export') + '</a><a class="action outline" href="' + base() + '/export">' + t('json') +
    '</a></div></div><p class="' + (open ? 'notice' : 'muted') + '">' + (open ? open + ' ' + t('openBeforeExport') + '. ' : '') + t('handoffNote') +
    '</p><div class="split handoff"><nav class="pane section-nav" aria-label="' + t('handoff') + '">' +
    segments.map(([id, ...names]) => {
      const rows = fields.filter(field => field.segment === id);
      const bad = rows.filter(field => items[field.id].status === 'conflict' || (field.required && !items[field.id].value)).length;
      const shots = slots.filter(slot => slot.segment === id).reduce((sum, slot) => sum + slotPhotos(slot.id).length, 0);
      return '<button type="button" class="segment ' + (id === segment ? 'active' : '') + '" data-action="segment" data-segment="' + id +
        '" aria-current="' + (id === segment ? 'step' : 'false') + '"><span class="segment-id">' + id + '</span><span class="step-title">' + esc(label(names)) +
        '<small>' + rows.filter(field => items[field.id].value).length + '/' + rows.length + ' ' + t('tileFields') + ' · ' + shots + ' ' + t('photosWord') + '</small></span>' +
        (bad ? ' <span class="dot">' + bad + '</span>' : '') + '</button>';
    }).join('') + '</nav><div class="pane evidence-pane">' +
    (fields.filter(field => field.segment === segment).map(fieldLine).join('') || '') +
    '<div class="chips">' + slots.filter(slot => slot.segment === segment).map(slot => '<button type="button" class="chip ' + slotState(slot) +
      '" data-action="step" data-step="room:' + slot.room + '" data-slot="' + slot.id + '"><span class="tick">' + icons[slotState(slot)] + '</span>' +
      esc(label(slot.title)) + ' · ' + slotPhotos(slot.id).length + '</button>').join('') + '</div></div></div>';
}

function render() {
  document.documentElement.lang = lang;
  const options = visits.map(row => '<option value="' + row.id + '" ' + (current?.id === row.id && !fresh ? 'selected' : '') + '>' +
    esc(row.id === 'demo' ? t('demo') : visitName(row)) + '</option>').join('');
  const tools = '<select class="visit-picker" aria-label="' + t('choose') + '"><option value="" ' + (fresh ? 'selected' : '') + ' disabled>' +
    t('choose') + '</option>' + options + '</select>' + btn('new', t('new'), 'dark mini') +
    '<button class="action outline mini" type="button" data-action="lang" lang="' + (lang === 'en' ? 'de' : 'en') + '">' + (lang === 'en' ? 'DE' : 'EN') + '</button>';
  const live = current && !fresh;
  top.innerHTML = '<div class="topbar"><button type="button" class="logo" data-action="menu" aria-label="' + t('steps') + '" aria-expanded="' + drawer +
    '"><span class="mark" aria-hidden="true"><span class="burger">☰</span><span class="gem">◇</span></span><span class="wordmark">Reonic <span class="product">' +
    t('product') + '</span></span>' + (live ? '<span class="here">' + esc(visitName(current)) + '</span>' : '') + '</button><div class="top-actions"><span class="tools">' +
    tools + '</span>' + (live ? '<button type="button" class="action outline mini guide ' + (guide ? '' : 'off') + '" data-action="guide" aria-pressed="' + !guide +
      '" title="' + t(guide ? 'guidePause' : 'guideResume') + '" aria-label="' + t(guide ? 'guidePause' : 'guideResume') + '">' + (guide ? '❚❚' : '▶') + '</button>' + btn('record', recorder ? '■ ' + t('stopShort') : '● ' + t('record'), 'rec ' + (recorder ? 'on' : '')) : '') + '</div></div>' +
    (recorder ? '<div class="live" aria-live="polite"><b>● ' + t('live') + (guide ? '' : ' · ' + t('guideOff')) + '</b><span id="live-text"></span></div>' : '') +
    (watch ? '<div class="live"><b>● ' + t(remote?.live != null ? 'live' : 'mirror') + '</b><span>' + esc(remote ? remote.live || (remote.camera ? t('cameraOn') : '') : t('mirrorWait')) +
      '</span></div>' : '');
  liveCaption();
  if (!current || fresh) {
    app.innerHTML = '<div class="center"><section class="panel start"><p class="eyebrow">Reonic · ' + t('product') + '</p><h2>' + t('intro') +
      '</h2><p class="muted">' + t('description') + '</p><form data-form="new">' +
      '<label>' + t('address') + '<input name="address" maxlength="160" required autofocus autocomplete="street-address"></label>' +
      '<div class="actions"><button class="action">' + t('create') + '</button>' + btn('demo', t('demo'), 'outline') + '</div></form><div class="tools">' + tools + '</div></section></div>';
  } else {
    const list = steps();
    const index = list.findIndex(row => row.id === step);
    const open = unresolved(list);
    const next = nextTarget();
    const kid = (row, target, state, title, active) => '<button type="button" role="treeitem" class="kid ' + state + (active ? ' active' : '') +
      '" data-action="step" data-step="' + row.id + '" ' + target + '><span class="tick">' + icons[state] + '</span>' + esc(title) + '</button>';
    const kids = row => row.id.startsWith('room:') ? rooms().find(room => room.type === row.id.slice(5)).slots.map(slot =>
        kid(row, 'data-slot="' + slot.id + '"', slotState(slot), label(slot.title) + (slot.required ? ' *' : ''), row.id === step && slot.id === slotId))
      : row.id === 'review' ? reviewItems().map(field => kid(row, 'data-field="' + field.id + '"', itemOpen(field) ? 'flag' : 'done', label(field.title),
        row.id === step && field.id === reviewField))
      : row.id === 'handoff' ? segments.map(([id, ...names]) => kid(row, 'data-segment="' + id + '"', 'todo', id + ' ' + label(names), row.id === step && id === segment)) : [];
    app.innerHTML = '<div class="work"><nav class="panel steps ' + (drawer ? 'open' : '') + '" role="tree" aria-label="' + t('steps') + '"><div class="steps-head"><strong>' +
      esc(visitName(current)) + '</strong><span class="pill ' + (open ? 'warn' : '') + '">' + (open ? '⚠ ' + open + ' ' + t('unresolved') : '✓ ' + t('allClear')) +
      '</span><div class="tools">' + tools + '</div></div>' +
      list.map(row => {
        const rows = kids(row);
        return '<button type="button" role="treeitem" class="step ' + row.state + (row.id === step ? ' active' : '') + '" data-action="step" data-step="' + row.id +
          '" ' + (rows.length ? 'data-parent="true" aria-expanded="' + (row.id === expanded) + '"' : '') + ' aria-current="' + (row.id === step ? 'step' : 'false') +
          '"><span class="tick">' + icons[row.state] + '</span><span class="step-title">' + esc(row.title) + (row.sub ? '<small>' + row.sub + '</small>' : '') +
          '</span>' + (row.open ? '<span class="dot">' + row.open + '</span>' : '') + (rows.length ? '<span class="caret">' + (row.id === expanded ? '▾' : '▸') + '</span>' : '') +
          '</button>' + (rows.length && row.id === expanded ? '<div class="kids" role="group">' + rows.join('') + '</div>' : '');
      }).join('') + '<p class="steps-opt">' + t('optional') + '</p><button type="button" role="treeitem" class="step extra ' + (step === 'plan' ? 'active' : '') +
        '" data-action="step" data-step="plan"><span class="tick">' + (current.route.length ? '✓' : '+') + '</span><span class="step-title">' + t('plan') +
        '<small>' + t(current.route.length ? 'planOn' : 'planOff') + '</small></span></button>' + (drawer ? '</nav><button type="button" class="backdrop" data-action="menu" aria-label="' + t('close') + '"></button>' : '</nav>') +
      '<section class="panel stage"><header class="stage-head"><div><p class="eyebrow">' + (index < 0 ? t(step === 'plan' ? 'optional' : 'memoEyebrow')
        : t('stepWord') + ' ' + (index + 1) + '/' + list.length) + '</p><h2>' + esc(index < 0 ? t(step) : list[index].title) + '</h2></div>' +
      (next ? btn('next', t('nextStep') + ': ' + next.title + ' →', 'dark next') : '') + '</header>' +
      (step === 'plan' ? planView() : step === 'memo' ? memoView() : step === 'review' ? reviewView() : step === 'handoff' ? handoffView()
        : roomView(step.slice(5))) + '</section></div>';
    for (const node of app.querySelectorAll('.step.active,.chip.active,.segment.active')) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    statusBar(list);
  }
  const finder = app.querySelector('#viewfinder');
  if (finder) finder.srcObject = camera.stream;
  app.setAttribute('aria-busy', String(pending));
  publish();
}

async function load(id) {
  current = await api(base(id));
  segment = '1.1';
  fresh = false;
  consent = false;
  focus();
  localStorage.setItem('visit', current.id);
}

function filePicker(accept, options = {}) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  if (options.camera) input.setAttribute('capture', 'environment');
  input.className = 'hidden-file';
  document.body.append(input);
  input.addEventListener('cancel', () => input.remove(), { once: true });
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.remove();
    if (file) options.onFile(file);
  }, { once: true });
  input.click();
}

function dialog(content) {
  const old = document.querySelector('dialog');
  if (old?.open) old.close();
  const box = document.createElement('dialog');
  box.className = 'modal';
  box.innerHTML = '<div class="stack">' + content + '</div>';
  document.body.append(box);
  box.addEventListener('close', () => {
    if (box.dataset.objectUrl) URL.revokeObjectURL(box.dataset.objectUrl);
    box.remove();
  }, { once: true });
  box.showModal();
  return box;
}

async function previewPhoto(file, slot) {
  let issues = [];
  try {
    const source = await createImageBitmap(file);
    const scale = Math.min(96 / source.width, 96 / source.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const grey = Uint8Array.from({ length: rgba.length / 4 }, (_, i) => .2126 * rgba[i * 4] + .7152 * rgba[i * 4 + 1] + .0722 * rgba[i * 4 + 2]);
    issues = photoIssues(source.width, source.height, measurePixels(grey, canvas.width, canvas.height));
    source.close();
  } catch { /* The server can still decode formats the browser cannot. */ }
  if (!issues.length) return uploadPhoto(file, slot);
  const url = URL.createObjectURL(file);
  const box = dialog('<div class="row"><h3>' + t('retake') + '</h3>' + btn('close-modal', t('close'), 'ghost mini') +
    '</div><img alt="" src="' + url + '"><p class="notice">' + t('previewIssue') + ' ' + esc(issuesText(issues)) + '</p><div class="actions">' +
    btn('pick-photo', t('retake'), 'dark', 'data-slot="' + slot + '" data-camera="true"') + '</div>');
  box.dataset.objectUrl = url;
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'action outline';
  save.textContent = t('upload');
  save.addEventListener('click', () => { box.close(); uploadPhoto(file, slot); });
  box.querySelector('.actions').append(save);
}

function showPhoto(id) {
  const photo = current.photos.find(row => row.id === id);
  if (!photo) return;
  const slot = slots.find(row => row.id === photo.slot);
  dialog('<div class="row"><h3>' + esc(label(slot.title)) + '</h3>' + btn('close-modal', t('close'), 'ghost mini') + '</div><img alt="' +
    esc(label(slot.title)) + '" src="' + media(photo.id + '.jpg') + '">' +
    (photo.quality.length ? '<p class="notice">' + esc(issuesText(photo.quality)) + '</p>' : '') +
    (photo.demo ? '<p class="inline-info">' + t('illustration') + '</p>' : '') +
    ('<form data-form="observation" data-photo="' + id + '"><label>' + t('photoObservation') +
      '<textarea name="text" maxlength="350" placeholder="' + esc(t('photoHelp')) + '">' + esc(photo.observation) +
      '</textarea></label><div class="actions"><button class="action">' + t('save') + '</button>' +
      btn('delete-photo', t('remove'), 'outline', 'data-photo="' + id + '"') + '</div></form>'));
}

async function work(fn) {
  if (pending) return;
  pending = true;
  app.setAttribute('aria-busy', 'true');
  try { await fn(); }
  catch (error) { message(t(error.message)); }
  finally { pending = false; render(); }
}

function uploadPhoto(file, slot) {
  return work(async () => {
    current = await api(base() + '/photos/' + slot, { method: 'POST', bytes: file });
    const added = current.photos.at(-1);
    photoSel = added.id;
    message(added.quality.length ? t('retake') + ' · ' + issuesText(added.quality) : t('scanned'));
  });
}

function uploadAudio(file, id) {
  return work(async () => {
    const filename = file.name ?? '';
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const mime = detectAudioType(bytes, file.type, filename);
    if (!mime) throw new Error('invalid_audio');
    message(t('processing'));
    current = await api(base(id) + '/memo?' + new URLSearchParams({ mime, filename, lang }), { method: 'POST', bytes: file });
    message(current.audio.status === 'gradium' ? t('saved') : t(current.audio.reason === 'no_speech_detected' ? 'noSpeech' : 'speechFallback'));
    if (current.id === id) go('memo');
  });
}

function liveCaption() {
  const node = document.querySelector('#live-text');
  if (node) node.textContent = liveText.trim().slice(-160) || t('listening');
  publish();
}

function stopRecording() {
  if (!recorder || recorder.state !== 'recording') return;
  recorder.state = 'inactive';
  clearTimeout(recordingTimer);
  recorder.node.disconnect();
  recorder.source.disconnect();
  stream.getTracks().forEach(track => track.stop());
  recorder.context.close();
  if (recorder.socket.readyState === 1) recorder.socket.send('stop');
  message(t('processing'));
}

async function toggleRecording() {
  if (recorder) return stopRecording();
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!consent || !navigator.mediaDevices?.getUserMedia || !Context) {
    message(t('noMic'));
    return;
  }
  const visit = current.id;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const context = new Context({ sampleRate: 24000 });
    await context.resume();
    const socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + base(visit) + '/live?lang=' + lang);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(4096, 1, 1);
    const ratio = context.sampleRate / 24000;
    node.onaudioprocess = event => {
      const input = event.inputBuffer.getChannelData(0);
      const out = new Int16Array(Math.floor(input.length / ratio));
      for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)])) * 0x7fff;
      if (socket.readyState === 1) socket.send(out.buffer);
    };
    source.connect(node);
    node.connect(context.destination);
    liveText = '';
    liveMark = 0;
    recorder = { state: 'recording', socket, context, source, node };
    let result;
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.type === 'text') { liveText += ' ' + data.text; liveCaption(); followTimer ??= setTimeout(follow, 700); }
      if (data.type === 'visit') heard(data.visit);
      if (data.type === 'done') result = data;
    };
    socket.onclose = () => {
      stopRecording();
      recorder = null;
      stream = null;
      if (current?.id !== visit) return render();
      const refresh = () => pending ? setTimeout(refresh, 300) : work(async () => {
        current = await api(base(visit));
        if (!camera) go('memo');
        message(result?.status === 'gradium' ? t('saved') : t(result?.reason === 'no_speech_detected' ? 'noSpeech' : 'speechFallback'));
      });
      refresh();
    };
    recordingTimer = setTimeout(stopRecording, 120_000);
    render();
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    recorder = null;
    message(t('noMic'));
  }
}

document.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control) return;
  const { action, slot, camera, photo } = control.dataset;
  if (action === 'lang' && !pending) {
    const notes = document.querySelector('textarea[name=text]');
    const value = notes?.value;
    lang = lang === 'en' ? 'de' : 'en';
    localStorage.setItem('lang', lang);
    render();
    const next = document.querySelector('textarea[name=text]');
    if (next && value !== undefined) next.value = value;
    return;
  }
  if (action === 'close-modal') return control.closest('dialog').close();
  if (pending) return;
  if (action === 'demo' && !recorder) return work(() => load(visits.some(row => row.id === 'home-1') ? 'home-1' : 'demo'));
  if (action === 'new') drawer = false;
  if (action === 'new' && !recorder) { fresh = true; render(); }
  if (action === 'menu') { drawer = !drawer; render(); }
  if (action === 'step') {
    const opening = control.dataset.parent && expanded !== control.dataset.step;
    if (control.dataset.parent && !opening && step === control.dataset.step) expanded = null;
    else go(control.dataset.step, control.dataset);
    drawer = drawer && Boolean(control.dataset.parent);
    render();
  }
  if (action === 'next') { const next = nextTarget(); go(next.step, next); render(); }
  if (action === 'slot') { slotId = control.dataset.id; photoSel = null; closeCamera(); render(); }
  if (action === 'guide') { guide = !guide; liveMark = liveText.length; message(t(guide ? 'guideOn' : 'guideOff')); render(); }
  if (action === 'shutter') shutter();
  if (action === 'close-camera') { closeCamera(); render(); }
  if (action === 'review-item') { reviewField = control.dataset.id; render(); }
  if (action === 'select-photo') { photoSel = photo; render(); }
  if (action === 'segment') { segment = control.dataset.segment; render(); }
  if (action === 'resolve') work(async () => {
    current = await api(base() + '/resolutions/' + control.dataset.field, { method: 'PUT',
      json: { value: control.dataset.value, source: control.dataset.source } });
  });
  if (action === 'reopen') work(async () => { current = await api(base() + '/resolutions/' + control.dataset.field, { method: 'DELETE' }); });
  if (action === 'photo-detail') showPhoto(photo);
  if (action === 'pick-photo') {
    control.closest('dialog')?.close();
    filePicker('image/*', { camera: camera === 'true', onFile: file => previewPhoto(file, slot) });
  }
  if (action === 'delete-photo') {
    control.closest('dialog').close();
    work(async () => { current = await api(base() + '/photos/' + photo, { method: 'DELETE' }); });
  }
  if (action === 'roof-fallback') work(async () => { current = await api(base() + '/roof-fallback', { method: 'POST' }); });
  if (action === 'record') {
    if (recorder || (consent && step === 'memo')) toggleRecording();
    else { go('memo'); drawer = false; render(); }
  }
  if (action === 'play-clip') playClip(control.dataset);
  if (action === 'pick-audio' && consent && !recorder) filePicker(audioAccept, { onFile: file => uploadAudio(file, current.id) });
  if (action === 'pick-plan') filePicker('image/*', { onFile: file => work(async () => {
    current = await api(base() + '/plan', { method: 'POST', bytes: file });
  }) });
  if (action === 'map-pin' && event.detail) {
    const { top, left, width, height } = control.getBoundingClientRect();
    const form = document.querySelector('[data-form=room]');
    form.elements.x.value = Math.round((event.clientX - left) / width * 100);
    form.elements.y.value = Math.round((event.clientY - top) / height * 100);
    form.elements.name.focus();
  }
  if (action === 'remove-room') work(async () => {
    const rooms = current.rooms.filter((_, i) => i !== Number(control.dataset.index));
    current = await api(base() + '/rooms', { method: 'PUT', json: { rooms } });
  });
});

document.addEventListener('change', event => {
  if (event.target.classList.contains('visit-picker')) {
    drawer = false;
    if (!recorder && !pending) work(() => load(event.target.value));
    else event.target.value = current.id;
  }
  if (event.target.id === 'consent') {
    consent = event.target.checked;
    for (const node of app.querySelectorAll('[data-action=pick-audio],[data-action=record]')) node.disabled = !consent;
  }
});

document.addEventListener('submit', event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (form.dataset.form === 'new') work(async () => {
    current = await api('/api/visits', { method: 'POST', json: { address: data.address, lang } });
    visits.unshift(current);
    fresh = false;
    segment = '1.1';
    consent = false;
    focus();
    localStorage.setItem('visit', current.id);
  });
  if (form.dataset.form === 'resolve') work(async () => {
    current = await api(base() + '/resolutions/' + form.dataset.field, { method: 'PUT', json: { value: data.value, source: 'manual' } });
  });
  if (form.dataset.form === 'notes') work(async () => {
    current = await api(base() + '/transcript', { method: 'PUT', json: { text: data.text } });
    message(t('saved'));
  });
  if (form.dataset.form === 'observation') work(async () => {
    current = await api(base() + '/photos/' + form.dataset.photo, { method: 'PUT', json: { observation: data.text } });
    form.closest('dialog').close();
    message(t('saved'));
  });
  if (form.dataset.form === 'room') work(async () => {
    const rooms = [...current.rooms, { name: data.name, type: data.type, floor: Number(data.floor),
      x: Number(data.x) / 100, y: Number(data.y) / 100 }];
    current = await api(base() + '/rooms', { method: 'PUT', json: { rooms } });
  });
});

work(async () => {
  visits = await api('/api/visits');
  const saved = localStorage.getItem('visit');
  await load(visits.some(row => row.id === saved) ? saved : visits.some(row => row.id === 'home-1') ? 'home-1' : 'demo');
});
api('/api/sample-evaluation').then(data => { evaluation = data; if (isSample(current?.id ?? '') && !pending) render(); }).catch(() => {});
if (watch) mirror();
