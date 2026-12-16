import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fields, slots } from './survey.js';

const numberWords = new Map([
  ['one', 'eins', 'ein', 'eine'], ['two', 'zwei'], ['three', 'drei'], ['four', 'vier'], ['five', 'fünf'],
  ['six', 'sechs'], ['seven', 'sieben'], ['eight', 'acht'], ['nine', 'neun'], ['ten', 'zehn'],
].flatMap((words, i) => words.map(word => [word, String(i + 1)])));
const numberAlternatives = [...numberWords.keys()].join('|');
const ampUnit = '(?:amps?|amperes?|A)';
const mainFuse = '(?:main fuse|Hauptsicherung)';

const patterns = {
  household_size: new RegExp('\\b(\\d{1,2}\\s*|(?:' + numberAlternatives + ')\\s+)(?:occupants?|people|residents?|Person(?:en)?|Bewohner(?:in(?:nen)?)?)\\b', 'i'),
  building_type: /\b(detached(?: house)?|semi-detached(?: house)?|terraced(?: house)?|single.family house|multi.family house|Einfamilienhaus|Reihenhaus|Doppelhaushälfte)\b/i,
  roof_material: /\b(clay tiles?|concrete(?: [A-Za-z]+){0,2} tiles?|slate|metal roof|Tonziegel|Betondachsteine|Schiefer|Metalldach)\b/i,
  roof_pitch: /\b(?:roof pitch|pitch|dachneigung|drone says)(?:\s+(?:is|of|ist))?\s*[:=]?\s*(\d{1,2}|twenty-eight|thirty-five)\s*(?:degrees?\b|grad\b|°)/i,
  roof_tile_type: /\b(Frankfurt(?:er)? pan tiles?|Frankfurter Pfannen?|beaver tails?|flat tiles?|Biber(?:schwanz)?ziegel|Flachziegel)\b/i,
  heating_type: /\b(gas (?:boiler|heating)|oil (?:boiler|heating)|heat pump|Gasheizung|Gaskessel|Ölheizung|Ölkessel|Wärmepumpe)\b/i,
  hot_water_cylinder: /\b(\d{2,4}\s*(?:L\b|lit(?:re|er)s?\b))[^.!?\n]{0,32}\b(?:cylinder|Speicher|Warmwasserspeicher)\b/i,
  main_fuse_rating: new RegExp('\\b(?:' + mainFuse + '(?:\\s+(?:is(?:\\s+rated)?|ist|rated)(?:\\s+at)?)?\\s*[:=]?\\s*' +
    '(\\d{1,3}\\s*|(?:' + numberAlternatives + ')\\s+)' + ampUnit + '\\b(?![-\\s]+hours?\\b)|(\\d{1,3}\\s*|(?:' + numberAlternatives +
    ')\\s+)' + ampUnit + '(?:\\s+|\\s*-\\s*)' + mainFuse + '\\b)', 'i'),
  annual_consumption: /\b(\d[\d., ]*\s*kWh)\s*(?:\/\s*(?:a|year|Jahr)\b|per year|pro Jahr|jährlich)/i,
  meter_id: /(?:meter (?:number|id)|Zählernummer)(?:\s+(?:is|ist))?\s*[:#]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,30})\b/i,
  radiator_changes: /\b(?:radiators?|Heizkörper)\s*:\s*([^.!?\n]+)/i,
  heat_pump_space: /\b(?:heat pump location|Wärmepumpenstandort)\s*:\s*([^.!?\n]+)/i,
  battery_space: /\b(?:battery space|Batteriestellplatz)\s*:\s*([^.!?\n]+)/i,
};

const canonical = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/^(0+)(?=\d)/, '');
const fieldValue = (field, match) => {
  const value = (match[1] ?? match[2]).trim();
  if (field === 'household_size' || field === 'main_fuse_rating') {
    const number = numberWords.get(value.toLowerCase()) ?? value;
    return field === 'main_fuse_rating' ? number + ' A' : number;
  }
  if (field === 'roof_pitch') return ({ 'twenty-eight': '28', 'thirty-five': '35' }[value.toLowerCase()] ?? value) + '°';
  if (field === 'roof_tile_type' && /^frankfurt/i.test(value)) return 'Frankfurt pan tile';
  return value;
};

const numericFields = new Set(['household_size', 'roof_pitch', 'main_fuse_rating', 'annual_consumption', 'hot_water_cylinder']);
const visualFields = new Set(fields.filter(field => field.slot).map(field => field.id));
const firstNumber = value => String(value).replace(/(\d)[.,\s](?=\d{3}(?:\D|$))/g, '$1').match(/\d+(?:[.,]\d+)?/)?.[0].replace(',', '.');
const freeText = new Set(['radiator_changes', 'heat_pump_space', 'battery_space']);
const agree = (id, a, b) => {
  if (freeText.has(id)) return true;
  if (numericFields.has(id)) {
    const x = firstNumber(a), y = firstNumber(b);
    if (x && y) return Number(x) === Number(y);
  }
  const x = canonical(String(a)), y = canonical(String(b));
  return x === y || (id !== 'meter_id' && (x.includes(y) || y.includes(x)));
};
export const usablePhoto = photo => !photo.quality.length && photo.vision?.matchesSlot !== false;

function regexClaims(text, source, extra = {}, only = null) {
  const claims = {};
  for (const [id, regex] of Object.entries(patterns)) {
    if (only && !only(id)) continue;
    const matches = [...text.matchAll(new RegExp(regex, regex.flags + 'g'))];
    const match = id === 'roof_pitch' ? matches.at(-1) : matches[0];
    if (match) claims[id] = [{ value: fieldValue(id, match), source, quote: source === 'transcript' ? match[0] : text, ...extra }];
  }
  return claims;
}

function photoClaims(photos, claims) {
  for (const photo of photos.filter(usablePhoto)) {
    if (photo.observation) {
      const typed = regexClaims(photo.observation, 'photo_observation', { photoId: photo.id },
        id => fields.find(field => field.id === id).slot === photo.slot);
      for (const [id, rows] of Object.entries(typed)) (claims[id] ??= []).push(...rows);
    }
    for (const [id, value] of Object.entries(photo.vision?.facts ?? {})) {
      if (value === null || value === '' || !fields.some(field => field.id === id) || id === 'site_address') continue;
      (claims[id] ??= []).push({ value: String(value).slice(0, 160), source: 'photo_vision', photoId: photo.id,
        quote: String(photo.vision.summary || value).slice(0, 300) });
    }
  }
  return claims;
}

// Photos outrank the memo for things that can be seen; the memo outranks photos for household facts.
export function assemble({ address, photos, resolutions = {} }, claims, provider) {
  const items = Object.fromEntries(fields.map(field => [field.id, { value: null, evidence: [], confidence: null }]));
  items.site_address = { value: address, evidence: [{ source: 'installer_input', quote: address }], confidence: 1 };
  const flags = [];
  for (const { id } of fields) {
    const rows = claims[id] ?? [];
    if (!rows.length || id === 'site_address') continue;
    const groups = [];
    for (const row of rows) (groups.find(group => agree(id, group[0].value, row.value)) ?? groups[groups.push([]) - 1]).push(row);
    const isPhoto = row => Boolean(row.photoId);
    if (groups.length === 1) {
      const both = rows.some(isPhoto) && rows.some(row => !isPhoto(row));
      items[id] = { value: rows[0].value, evidence: rows, confidence: both ? 0.95 : rows.some(isPhoto) ? 0.85 : 0.8 };
      continue;
    }
    const prefer = visualFields.has(id) ? 'photo' : 'memo';
    const pick = rows.find(row => isPhoto(row) === (prefer === 'photo') && (isPhoto(row) || row.speaker === 'installer')) ??
      rows.find(row => isPhoto(row) === (prefer === 'photo')) ?? rows.find(row => row.speaker === 'installer') ?? rows[0];
    const conflictKey = groups.map(group => canonical(String(group[0].value))).sort().join('|');
    const conflict = {
      evidence: rows, conflictKey,
      options: groups.map(group => ({ value: group[0].value, source: group.some(isPhoto) ? 'photo' : 'memo',
        speaker: group.find(row => !isPhoto(row))?.speaker ?? null,
        photoId: group.find(isPhoto)?.photoId ?? null, quote: group[0].quote })),
      suggested: { value: pick.value, source: isPhoto(pick) ? 'photo' : pick.speaker === 'installer' && prefer === 'photo' ? 'installer' : 'memo' },
    };
    const resolution = resolutions[id];
    if (resolution?.key === conflictKey) {
      items[id] = { value: resolution.value, confidence: 1, status: 'resolved',
        resolution: { source: resolution.source, at: resolution.at }, ...conflict };
      flags.push({ code: 'conflict_resolved', fieldId: id });
    } else {
      items[id] = { value: null, confidence: null, status: 'conflict', ...conflict };
      flags.push({ code: 'conflict', fieldId: id });
    }
  }
  for (const { id } of fields) {
    const entry = resolutions[id];
    if (entry?.key === 'manual' && !items[id].value && !items[id].status) {
      items[id] = { value: entry.value, evidence: [{ source: 'installer_input', quote: entry.value }], confidence: 1, manual: true };
    }
  }
  for (const field of fields) {
    if (field.required && !items[field.id].value) flags.push({ code: 'required_field_missing', fieldId: field.id });
  }
  const hasUsable = id => photos.some(photo => photo.slot === id && usablePhoto(photo));
  for (const slot of slots) {
    if (slot.required && !hasUsable(slot.id)) flags.push({ code: 'required_photo_missing', slotId: slot.id });
  }
  if (!hasUsable('main_fuse')) flags.push({ code: 'main_fuse_not_photographed', slotId: 'main_fuse' });
  for (const photo of photos) {
    if (photo.vision?.matchesSlot === false) flags.push({ code: 'photo_content_mismatch', slotId: photo.slot, photoId: photo.id });
  }
  return { provider, items, flags };
}

const formatHints = {
  household_size: 'integer number of people living in the home, e.g. "4"',
  building_type: 'one of: single-family house, semi-detached house, terraced house, multi-family house',
  roof_material: 'clay tile, concrete tile, slate, metal, or name the material',
  roof_pitch: 'degrees, e.g. "28°"',
  roof_tile_type: 'e.g. "Frankfurt pan tile", "beaver tail", "flat tile"',
  heating_type: 'one of: gas boiler, oil boiler, heat pump, district heating, electric, or name it',
  hot_water_cylinder: 'volume in litres, e.g. "160 L"',
  main_fuse_rating: 'amps, e.g. "63 A"',
  annual_consumption: 'e.g. "18500 kWh"',
  meter_id: 'meter number exactly as printed, no spaces',
  radiator_changes: 'short phrase',
  heat_pump_space: 'short phrase describing the outdoor unit location',
  battery_space: 'short phrase describing the battery location',
};
const fieldGuide = fields.filter(field => formatHints[field.id])
  .map(field => '- ' + field.id + ' (' + field.title[0] + '): ' + formatHints[field.id]).join('\n');
const system = 'You are a site-survey assistant for solar, battery and heat pump installers. ' +
  'Only report what the evidence actually states or shows. Never guess. Reply with one JSON object and nothing else.';
const memoPrompt = transcript => 'Transcript of a site-visit memo or conversation (English or German):\n"""\n' + transcript +
  '\n"""\nExtract survey facts. Fields:\n' + fieldGuide +
  '\nReturn {"claims":[{"field":"<field id>","value":"<value in the stated format>","quote":"<verbatim quote, max 200 chars>","speaker":"homeowner|installer|unknown"}]}.' +
  ' If one speaker corrects their own earlier estimate (for example with a measurement), return only their final value.' +
  ' If the homeowner states a value and the installer states a different one, always return one claim for each, even when the installer sounds certain.' +
  ' Omit fields that are not mentioned.';
const photoPrompt = slot => 'This site-visit photo was filed under "' + slot.title[0] + '". Fields you may read from it:\n' + fieldGuide +
  '\nReturn {"summary":"<one sentence: what is visible>","matchesSlot":<true if the photo shows what "' + slot.title[0] +
  '" needs, else false>,"facts":{"<field id>":"<value in the stated format>"}}.' +
  ' Include a fact only if it is clearly visible or legible in the image (labels, nameplates, ratings, materials).';

export function llmProvider({ key = process.env.ANTHROPIC_API_KEY || process.env.LLM_API_KEY,
  anthropic = Boolean(process.env.ANTHROPIC_API_KEY) || !process.env.LLM_BASE_URL,
  base = process.env.LLM_BASE_URL || (anthropic ? 'https://api.anthropic.com/v1' : 'https://api.openai.com/v1'),
  model = process.env.LLM_MODEL || (anthropic ? 'claude-sonnet-5-5' : 'gpt-4o'), fetcher = fetch } = {}) {
  const post = async (url, headers, body) => {
    const response = await fetcher(base.replace(/\/$/, '') + url, { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error('llm_unavailable');
    return response.json();
  };
  // content is a string or [{ text }, { jpg }] parts
  const ask = async content => {
    const parts = typeof content === 'string' ? [{ text: content }] : content;
    const text = anthropic
      ? (await post('/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model, max_tokens: 2000, system,
        messages: [{ role: 'user', content: parts.map(part => part.jpg
          ? { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: part.jpg.toString('base64') } }
          : { type: 'text', text: part.text }) }] })).content.find(block => block.type === 'text').text
      : (await post('/chat/completions', { Authorization: 'Bearer ' + key }, { model, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: parts.map(part => part.jpg
          ? { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + part.jpg.toString('base64') } }
          : { type: 'text', text: part.text }) }] })).choices[0].message.content;
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  };
  const digest = text => createHash('sha1').update(text).digest('hex');
  const memoCurrent = visit => visit.ai?.hash === digest(visit.transcript);
  return {
    name: 'llm',
    pending: visit => Boolean(key) && ((visit.transcript && !memoCurrent(visit)) ||
      visit.photos.some(photo => !photo.quality.length && !photo.demo && !photo.vision)),
    // Reads memo and photos once and caches the result on the visit; failures leave the regex fallback in place.
    async enrich(visit, readPhoto) {
      const jobs = [];
      if (visit.transcript && !memoCurrent(visit)) jobs.push(ask(memoPrompt(visit.transcript)).then(result => {
        const memo = {};
        for (const claim of Array.isArray(result.claims) ? result.claims : []) {
          if (!formatHints[claim?.field] || !claim.value) continue;
          (memo[claim.field] ??= []).push({ value: String(claim.value).slice(0, 160), source: 'transcript',
            quote: String(claim.quote || claim.value).slice(0, 300), speaker: claim.speaker ?? 'unknown' });
        }
        visit.ai = { hash: digest(visit.transcript), memo };
      }));
      for (const photo of visit.photos.filter(photo => !photo.quality.length && !photo.demo && !photo.vision)) {
        jobs.push(Promise.resolve(readPhoto(photo)).then(jpg => ask([{ text: photoPrompt(slots.find(slot => slot.id === photo.slot)) }, { jpg }])).then(result => {
          photo.vision = { summary: String(result.summary ?? '').slice(0, 300), matchesSlot: result.matchesSlot !== false,
            facts: result.facts && typeof result.facts === 'object' ? result.facts : {} };
        }));
      }
      const results = await Promise.allSettled(jobs);
      return { failed: results.filter(result => result.status === 'rejected').length, total: results.length };
    },
    async extract(visit) {
      const memo = memoCurrent(visit) ? structuredClone(visit.ai.memo) : regexClaims(visit.transcript, 'transcript');
      const survey = assemble(visit, photoClaims(visit.photos, memo), memoCurrent(visit) ? 'llm:' + model : 'stub');
      if (!key) survey.flags.push({ code: 'llm_not_configured' });
      return survey;
    },
  };
}

export const surveyProviders = {
  stub: () => ({
    name: 'stub',
    async extract(visit) {
      return assemble(visit, photoClaims(visit.photos, regexClaims(visit.transcript, 'transcript')), 'stub');
    },
  }),
  llm: llmProvider,
};

export function getSurveyProvider(name = 'stub') {
  if (!Object.hasOwn(surveyProviders, name)) throw new Error('Unsupported LLM_PROVIDER: ' + name);
  return surveyProviders[name]();
}

export function wavFromAudio(bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-t', '120',
      '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'], signal: AbortSignal.timeout(15_000) });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) return reject(new Error('Could not decode audio'));
      const wav = Buffer.concat(chunks);
      wav.writeUInt32LE(wav.length - 8, 4);
      for (let i = 12; i + 8 <= wav.length;) {
        if (wav.toString('ascii', i, i + 4) === 'data' && wav.length > i + 8) {
          wav.writeUInt32LE(wav.length - i - 8, i + 4);
          return resolve(wav);
        }
        const size = wav.readUInt32LE(i + 4);
        i += 8 + size + (size % 2);
      }
      reject(new Error('Could not find WAV audio'));
    });
    child.stdin.end(bytes);
  });
}

export async function transcribe(bytes, language, { key = process.env.GRADIUM_API_KEY, fetcher = fetch, decode = wavFromAudio } = {}) {
  if (!key) return { text: '', source: 'manual_required', reason: 'stt_not_configured' };
  try {
    const audio = await decode(bytes);
    const query = new URLSearchParams({ json_config: JSON.stringify({ language }) });
    let failure;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetcher('https://api.gradium.ai/api/speech/asr?' + query, {
          method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'audio/wav' },
          body: audio, signal: AbortSignal.timeout(40_000),
        });
        if (!response.ok) throw new Error('http_' + response.status);
        const messages = (await response.text()).split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
        if (messages.some(message => message.type === 'error')) throw new Error('asr_error');
        const text = messages.filter(message => message.type === 'text').map(message => message.text.trim()).join(' ');
        console.log('transcription:', text ? 'ok' : 'no_speech', 'wav_bytes=' + audio.length);
        return text ? { text, source: 'gradium' } : { text: '', source: 'manual_required', reason: 'no_speech_detected' };
      } catch (error) { failure = error; }
    }
    console.error('transcription failed:', failure.name, failure.message, 'wav_bytes=' + audio.length);
    throw failure;
  } catch {
    return { text: '', source: 'manual_required', reason: 'stt_unavailable' };
  }
}
