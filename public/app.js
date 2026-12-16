import { fields, roomTypes, segments, slots } from '/survey.js';
import { measurePixels, photoIssues } from '/quality.js';
import { audioAccept, detectAudioType } from '/audio.js';
import { copy } from './copy.js';

const app = document.querySelector('#app');
const top = document.querySelector('#top');
const notice = document.querySelector('#notice');
let lang = localStorage.getItem('lang') === 'de' ? 'de' : 'en';
let current, visits = [], evaluation, view = 'capture', segment = '1.1', fresh = false;
let stream, recorder, audioChunks = [], recordingVisit, recordingTimer, consent = false;
let pending = false, toastTimer;
const t = key => copy[key]?.[lang === 'de' ? 1 : 0] ?? copy.unavailable[lang === 'de' ? 1 : 0];
const label = pair => pair[lang === 'de' ? 1 : 0];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const base = id => '/api/visits/' + encodeURIComponent(id ?? current.id);
const media = name => base() + '/media/' + name;
const segmentName = id => label(segments.find(row => row[0] === id).slice(1));
const btn = (action, caption, cls = '', data = '') => '<button type="button" class="action ' + cls + '" data-action="' + action + '" ' + data + '>' + esc(caption) + '</button>';
const issuesText = issues => issues.map(t).join(', ');
const tabs = ['capture', 'plan', 'handoff'];
const isSample = id => /^home-[1-3]$/.test(id);
const visitName = row => isSample(row.id) ? t('sample') + ' ' + row.id.at(-1) : row.address;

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

const conflicts = () => current.survey.flags.filter(flag => flag.code === 'conflict').length;
function missing() {
  return current.survey.flags.filter(flag => ['required_field_missing', 'required_photo_missing'].includes(flag.code)).length;
}

function photoGrid(rows, editable) {
  return '<div class="grid">' + rows.map(slot => {
    const photos = current.photos.filter(photo => photo.slot === slot.id);
    const bad = photos.filter(photo => photo.quality.length);
    return '<article class="slot"><div class="row"><h3>' + esc(label(slot.title)) +
      (slot.required ? ' <span title="' + t('required') + '">*</span>' : '') + '</h3><span class="count">(' + photos.length + '/10)</span></div>' +
      (photos.length ? '<div class="thumbs">' + photos.map(photo =>
        '<button class="thumb ' + (photo.quality.length ? 'bad' : '') + '" data-action="photo-detail" data-photo="' + photo.id + '" aria-label="' +
        esc(label(slot.title) + (photo.quality.length ? ': ' + t('retake') : '')) + '"><img alt="" src="' + media(photo.id + '.jpg') + '">' +
        (photo.quality.length ? '<span>' + t('retake') + '</span>' : photo.demo ? '<span>Demo</span>' : '') + '</button>').join('') + '</div>'
        : '<div class="empty-slot">' + t('empty') + '</div>') +
      (bad.length ? '<p class="notice">' + esc(issuesText([...new Set(bad.flatMap(photo => photo.quality))])) + '</p>' : '') +
      (editable && photos.length < 10 ? '<div class="actions">' +
        btn('pick-photo', '◉ ' + t('take'), 'mini', 'data-slot="' + slot.id + '" data-camera="true"') +
        btn('pick-photo', t('upload'), 'outline mini', 'data-slot="' + slot.id + '"') + '</div>' : '') + '</article>';
  }).join('') + '</div>';
}

function roofPanel() {
  const hasRoof = current.photos.some(photo => photo.slot === 'roof_overview' && !photo.quality.length);
  if (hasRoof) return '';
  return '<section class="panel stack"><h3>' + t('roof') + '</h3>' +
    (current.roofFallback ? '<img alt="" class="roof-preview" src="' + media('roof-mock.svg') + '"><p class="notice">' + t('roofNote') + '</p>'
      : '<div>' + btn('roof-fallback', t('useMock'), 'outline') + '</div>') + '</section>';
}

function photoGroups() {
  if (!current.route.length) return [
    [segmentName('1.1'), slots.filter(slot => slot.segment === '1.1')],
    [segmentName('2.8'), slots.filter(slot => slot.segment === '2.8')],
  ];
  const used = new Set();
  const groups = [];
  for (const room of current.route) {
    if (used.has(room.type)) continue;
    used.add(room.type);
    groups.push([room.name, slots.filter(slot => slot.room === room.type)]);
  }
  const remainder = slots.filter(slot => !used.has(slot.room));
  if (remainder.length) groups.push([t('checklist'), remainder]);
  return groups;
}

function conflictBox(field, item) {
  if (item.status === 'resolved') return '<div class="conflict done"><span class="pill">✓ ' + t('resolvedBy') + ' · ' +
    t('opt_' + item.resolution.source) + '</span>' + btn('reopen', t('reopen'), 'ghost mini', 'data-field="' + field.id + '"') + '</div>';
  return '<div class="conflict"><strong>⚠ ' + t('conflictTitle') + '</strong>' + item.options.map(option => {
    const suggested = option.value === item.suggested.value;
    return '<div class="option ' + (suggested ? 'suggested' : '') + '"><div><small>' + t('opt_' + option.source) + (copy['speaker_' + option.speaker] && option.source === 'memo' ? ' (' + t('speaker_' + option.speaker) + ')' : '') +
      (suggested ? ' · <b>' + t('suggestedTag') + '</b>' : '') + '</small><p><b>' + esc(option.value) + '</b></p><p class="evidence">“' +
      esc(option.quote) + '”</p>' + (suggested ? '<p class="evidence">' + t('why_' + item.suggested.source) + '</p>' : '') + '</div><div class="actions">' +
      (option.photoId ? btn('photo-detail', t('evidence'), 'ghost mini', 'data-photo="' + option.photoId + '"') : '') +
      btn('resolve', t('useThis'), suggested ? 'mini' : 'outline mini', 'data-field="' + field.id + '" data-source="' + option.source +
        '" data-value="' + esc(option.value) + '"') + '</div></div>';
  }).join('') + '<form class="inline-form" data-form="resolve" data-field="' + field.id + '"><input name="value" maxlength="160" required aria-label="' +
    t('otherValue') + '" placeholder="' + t('otherValue') + '"><button class="action outline mini">' + t('confirm') + '</button></form></div>';
}

function fieldRows(rows) {
  return rows.map(field => {
    const item = current.survey.items[field.id];
    return '<div class="field-row"><div class="row"><h3>' + esc(label(field.title)) + (field.required ? ' *' : '') + '</h3>' +
      (item.confidence !== null ? '<span class="pill" title="' + t('confidence') + '">' + Math.round(item.confidence * 100) + '%</span>' : '') + '</div>' +
      '<p>' + esc(item.value ?? t(item.status === 'conflict' ? 'conflict' : 'noValue')) + '</p>' +
      (item.status ? conflictBox(field, item) : '') +
      (item.status === 'conflict' ? '' : item.evidence.map(evidence => '<p class="evidence">' + t('source_' + evidence.source) + ': “' + esc(evidence.quote) + '”' +
        (evidence.photoId ? ' ' + btn('photo-detail', t('evidence'), 'ghost mini', 'data-photo="' + evidence.photoId + '"') : '') + '</p>').join('')) + '</div>';
  }).join('');
}

function flagList() {
  return current.survey.flags.length ? '<ul class="flags">' + current.survey.flags.map(flag => {
    const row = fields.find(field => field.id === flag.fieldId) ?? slots.find(slot => slot.id === flag.slotId);
    return '<li class="' + (flag.code === 'conflict' ? 'hot' : '') + '">' + t(flag.code) + (row ? ' · ' + esc(label(row.title)) : '') +
      (flag.code === 'conflict' ? ' ' + btn('goto-field', t('review'), 'ghost mini', 'data-segment="' + row.segment + '"') : '') + '</li>';
  }).join('') + '</ul>' : '<p class="inline-info">' + t('allReady') + '</p>';
}

function captureView() {
  return '<div class="layout"><div class="stack"><section class="panel"><div class="title-row"><div><h2>' + t('checklist') +
    '</h2><p class="muted">' + t('checklistSub') + '</p></div></div>' +
    (current.route.length ? '<span class="pill">' + t('routeOrder') + '</span>' : '') +
    photoGroups().map(([title, rows], i) => rows.length ? '<div class="group"><h3 class="group-title"><span>' + String(i + 1).padStart(2, '0') +
      '</span>' + esc(title) + '</h3>' + photoGrid(rows, true) + '</div>' : '').join('') + '</section>' +
    roofPanel() + '</div><aside class="stack overview-aside"><section class="panel stack"><h3>' + t('memo') + '</h3><p class="muted">' +
    t('memoSub') + '</p><label class="consent"><span><input type="checkbox" id="consent" ' + (consent ? 'checked' : '') + '> ' + t('consent') +
    '</span></label><div class="actions">' +
    btn('record', recorder ? t('stop') : '● ' + t('record'), recorder ? 'dark' : '', consent || recorder ? '' : 'disabled') +
    btn('pick-audio', t('audioUpload'), 'outline', consent ? '' : 'disabled') + '</div>' +
    (current.audio ? '<audio controls src="' + media('memo.audio?v=' + (current.audio.updatedAt ?? '1')) + '"></audio>' : '') +
    (current.audio?.status === 'manual_required' ? '<p class="notice">' + t(current.audio.reason === 'no_speech_detected' ? 'noSpeech' : 'speechFallback') + '</p>' : '') +
    '<form data-form="notes"><label>' + t('notes') + '<textarea name="text" maxlength="12000">' + esc(current.transcript) +
    '</textarea></label><button class="action outline">' + t('save') + '</button></form></section><section class="panel"><h3>' +
    t('extracted') + '</h3>' + flagList() + '<div class="actions">' + btn('view', t('review'), 'dark full', 'data-view="handoff"') +
    '</div></section>' + (isSample(current.id) && evaluation ? '<section class="panel stack"><h3>' + t('benchmark') + '</h3><p>' +
      evaluation.fields.correct + '/' + evaluation.fields.total + ' · ' + t('benchmarkFields') + '<br>' +
      evaluation.photos.correct + '/' + evaluation.photos.total + ' · ' + t('benchmarkPhotos') + '</p><p class="muted">' +
      t('benchmarkScope') + '</p></section>' : '') + '</aside></div>';
}

function planView() {
  return '<div class="layout"><section class="panel stack"><div class="title-row"><div><h2>' + t('planTitle') + '</h2><p class="muted">' +
    t('planSub') + '</p></div></div><div>' + btn('pick-plan', current.plan ? t('replacePlan') : t('addPlan'), 'outline') + '</div>' +
    (current.plan ? '<p class="inline-info">' + t('planHelp') + '</p><div class="map"><button type="button" data-action="map-pin" aria-label="' +
      t('planPreview') + '"><img alt="' + t('planPreview') + '" src="' + media('blueprint.jpg?v=' + Date.parse(current.plan.uploadedAt)) + '"></button>' +
      '<svg class="pins" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
      current.route.map((room, i) => '<circle cx="' + (room.x * 100) + '" cy="' + (room.y * 100) + '" r="2.2" vector-effect="non-scaling-stroke"/>' +
        '<text x="' + (room.x * 100) + '" y="' + (room.y * 100) + '" dominant-baseline="middle" text-anchor="middle">' + (i + 1) + '</text>').join('') +
      '</svg></div><form class="plan-form" data-form="room"><label>' + t('room') + '<input name="name" maxlength="55" required></label><label>' +
      t('type') + '<select name="type">' + Object.entries(roomTypes).map(([id, names]) => '<option value="' + id + '">' + label(names) + '</option>').join('') +
      '</select></label><label>' + t('level') + '<input name="floor" type="number" min="-12" max="12" value="0" required></label><label>' +
      t('left') + '<input name="x" type="number" min="0" max="100" value="50" required></label><label>' + t('down') +
      '<input name="y" type="number" min="0" max="100" value="50" required></label><div class="actions"><button class="action">' +
      t('addRoom') + '</button></div></form>' : '') + '</section><aside class="panel"><h3>' + t('routeOrder') + '</h3>' +
    (current.route.length ? '<ol class="route">' + current.route.map((room, i) => {
      const idx = current.rooms.findIndex(item => item.name === room.name && item.type === room.type && item.x === room.x && item.y === room.y && item.floor === room.floor);
      return '<li><span class="pin-label">' + (i + 1) + '</span><div><strong>' + esc(room.name) + '</strong><br><small>' +
        label(roomTypes[room.type]) + ' · ' + t('level') + ' ' + room.floor + '</small></div>' +
        btn('remove-room', t('remove'), 'ghost mini', 'data-index="' + idx + '"') + '</li>';
    }).join('') + '</ol>' : '<p class="muted">' + t('align') + '</p>') + '</aside></div>';
}

function handoffView() {
  const i = segments.findIndex(row => row[0] === segment);
  const photoRows = slots.filter(slot => slot.segment === segment);
  return '<div class="stack"><section class="panel"><div class="title-row"><div><p class="eyebrow">' + t('internalMap') +
    '</p><h2>' + t('handoffTitle') + '</h2><p class="muted">' + t('handoffNote') + '</p></div></div><div class="actions"><a class="action" href="' +
    base() + '/export?format=zip">' + t('export') + '</a><a class="action outline" href="' + base() + '/export">' + t('json') +
    '</a></div></section><div class="handoff-layout"><nav class="panel section-nav" aria-label="' + t('handoff') + '">' +
    segments.map(([id, ...names]) => '<button class="segment ' + (id === segment ? 'active' : '') + '" data-action="segment" data-segment="' + id +
      '" aria-current="' + (id === segment ? 'step' : 'false') + '"><span class="segment-id">' + id + '</span>' + esc(label(names)) +
      (fields.some(field => field.segment === id && current.survey.items[field.id].status === 'conflict') ? ' <span class="dot" aria-label="' + t('conflict') + '">!</span>' : '') +
      '</button>').join('') +
    '</nav><section class="panel"><div class="title-row"><div><p class="eyebrow">' + segment + '</p><h2>' + esc(segmentName(segment)) +
    '</h2></div></div>' + fieldRows(fields.filter(field => field.segment === segment)) +
    (photoRows.length ? '<div class="group">' + photoGrid(photoRows, false) + '</div>' : '') +
    (segment === '1.1' && current.roofFallback && !current.photos.some(photo => photo.slot === 'roof_overview' && !photo.quality.length) ?
      '<p class="notice foot">' + t('roofNote') + '</p>' : '') + '<div class="row foot"><span class="pill ' + (missing() ? 'warn' : '') +
    '">' + (missing() ? missing() + ' · ' + t('missing') : t('allReady')) + '</span>' +
    (conflicts() ? '<span class="pill warn">' + conflicts() + ' · ' + t('conflictOpen') + '</span>' : '') +
    (i < segments.length - 1 ? btn('segment', t('next') + ' →', 'dark', 'data-segment="' + segments[i + 1][0] + '"') : '') +
    '</div></section></div></div>';
}

function render() {
  const previousSegmentScroll = app.querySelector('.section-nav')?.scrollLeft ?? 0;
  document.documentElement.lang = lang;
  const options = visits.map(row => '<option value="' + row.id + '" ' + (current?.id === row.id && !fresh ? 'selected' : '') + '>' +
    esc(row.id === 'demo' ? t('demo') : visitName(row)) + '</option>').join('');
  top.innerHTML = '<div class="topbar"><button type="button" class="logo" data-action="demo"><span class="mark" aria-hidden="true">◇</span>' +
    '<span>Reonic <span class="product">' + t('product') + '</span></span></button><div class="top-actions"><select id="visit-picker" aria-label="' +
    t('choose') + '"><option value="" ' + (fresh ? 'selected' : '') + ' disabled>' + t('choose') + '</option>' + options + '</select>' +
    btn('new', t('new'), 'dark mini') + '<button class="action outline mini" type="button" data-action="lang" lang="' +
    (lang === 'en' ? 'de' : 'en') + '">' + (lang === 'en' ? 'DE' : 'EN') + '</button></div></div>';
  if (!current || fresh) {
    app.innerHTML = '<div class="shell stack"><section class="hero"><div><p class="eyebrow">Reonic · ' + t('product') +
      '</p><h1>' + t('intro') + '</h1><p>' + t('description') + '</p></div></section><section class="panel"><form data-form="new">' +
      '<label>' + t('address') + '<input name="address" maxlength="160" required autofocus autocomplete="street-address"></label>' +
      '<div class="actions"><button class="action">' + t('create') + '</button>' + btn('demo', t('demo'), 'outline') + '</div></form></section></div>';
  } else {
    const total = fields.filter(row => row.required).length + slots.filter(row => row.required).length;
    app.innerHTML = '<div class="shell"><section class="hero"><div><p class="eyebrow">Reonic / ' +
      (current.id === 'demo' ? t('demo') : t('visit')) + '</p><h1>' + esc(visitName(current)) + '</h1><p>' +
      (current.id === 'demo' ? t('demoInfo') : isSample(current.id) ? t('sampleInfo') : t('description')) + '</p></div><div class="hero-stat"><strong>' + (total - missing()) +
      '/' + total + '</strong><br><small>' + t('ready') + '</small></div></section><nav class="tabs" aria-label="' + t('visit') + '">' +
      tabs.map(tab => '<button class="tab ' + (view === tab ? 'active' : '') + '" data-action="view" data-view="' + tab +
        '" aria-current="' + (view === tab ? 'page' : 'false') + '">' + t(tab) + '</button>').join('') + '</nav>' +
      (view === 'capture' ? captureView() : view === 'plan' ? planView() : handoffView()) + '</div>';
  }
  const segmentNav = app.querySelector('.section-nav');
  const activeSegment = segmentNav?.querySelector('[aria-current="step"]');
  if (activeSegment && segmentNav.scrollWidth > segmentNav.clientWidth) {
    segmentNav.scrollLeft = previousSegmentScroll;
    const active = activeSegment.getBoundingClientRect();
    const left = segmentNav.getBoundingClientRect().left + segmentNav.clientLeft;
    const right = left + segmentNav.clientWidth;
    if (active.left < left) segmentNav.scrollLeft += Math.floor(active.left - left);
    else if (active.right > right) segmentNav.scrollLeft += Math.ceil(active.right - right);
  }
  app.setAttribute('aria-busy', String(pending));
}

async function load(id) {
  current = await api(base(id));
  view = 'capture';
  segment = '1.1';
  fresh = false;
  consent = false;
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
    (view === 'capture' ? '<form data-form="observation" data-photo="' + id + '"><label>' + t('photoObservation') +
      '<textarea name="text" maxlength="350" placeholder="' + esc(t('photoHelp')) + '">' + esc(photo.observation) +
      '</textarea></label><div class="actions"><button class="action">' + t('save') + '</button>' +
      btn('delete-photo', t('remove'), 'outline', 'data-photo="' + id + '"') + '</div></form>' : ''));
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
    message(current.audio.status === 'gradium' ? t('saved') : t('speechFallback'));
  });
}

async function toggleRecording() {
  if (recorder) {
    if (recorder.state !== 'inactive') recorder.stop();
    return;
  }
  if (!consent || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    message(t('noMic'));
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    audioChunks = [];
    recordingVisit = current.id;
    recorder.ondataavailable = event => { if (event.data.size) audioChunks.push(event.data); };
    recorder.onstop = () => {
      clearTimeout(recordingTimer);
      const blob = new Blob(audioChunks, { type: recorder.mimeType });
      stream.getTracks().forEach(track => track.stop());
      stream = null;
      recorder = null;
      audioChunks = [];
      if (blob.size) uploadAudio(blob, recordingVisit);
      else render();
    };
    recorder.start();
    recordingTimer = setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 60_000);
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
  if (action === 'new' && !recorder) { fresh = true; render(); }
  if (action === 'view' && !recorder) { view = control.dataset.view; render(); }
  if (action === 'segment') { segment = control.dataset.segment; render(); }
  if (action === 'goto-field') { view = 'handoff'; segment = control.dataset.segment; render(); }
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
  if (action === 'record') toggleRecording();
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
  if (event.target.id === 'visit-picker') {
    if (!recorder && !pending) work(() => load(event.target.value));
    else event.target.value = current.id;
  }
  if (event.target.id === 'consent') {
    consent = event.target.checked;
    const record = document.querySelector('[data-action=record]');
    const upload = document.querySelector('[data-action=pick-audio]');
    if (record) record.disabled = !consent && !recorder;
    if (upload) upload.disabled = !consent;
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
    view = 'capture';
    segment = '1.1';
    consent = false;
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
