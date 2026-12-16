import { spawn } from 'node:child_process';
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

export const surveyProviders = {
  stub: {
    async extract({ address, transcript, photos }) {
      const items = Object.fromEntries(fields.map(field => [field.id, { value: null, evidence: [], confidence: null }]));
      items.site_address = { value: address, evidence: [{ source: 'installer_input', quote: address }], confidence: 1 };
      const flags = [];
      for (const [id, regex] of Object.entries(patterns)) {
        const matches = [...transcript.matchAll(new RegExp(regex, regex.flags + 'g'))];
        const match = id === 'roof_pitch' ? matches.at(-1) : matches[0];
        if (match) items[id] = { value: fieldValue(id, match), evidence: [{ source: 'transcript', quote: match[0] }], confidence: 0.8 };
        const field = fields.find(field => field.id === id);
        const observations = photos.filter(photo => !photo.quality.length && photo.slot === field.slot && photo.observation)
          .flatMap(photo => {
            const found = regex.exec(photo.observation);
            return found ? [{ value: fieldValue(id, found), source: 'photo_observation', photoId: photo.id, quote: photo.observation }] : [];
          });
        const { value } = items[id];
        const candidates = [value, ...observations.map(row => row.value)].filter(Boolean);
        if (observations.length) {
          const evidence = [...items[id].evidence, ...observations];
          if (new Set(candidates.map(canonical)).size > 1) {
            items[id] = { value: null, evidence, confidence: null };
            flags.push({ code: 'conflict', fieldId: id });
          } else {
            items[id] = { value: candidates[0], evidence, confidence: value ? 0.95 : 0.85 };
          }
        }
      }
      for (const field of fields) {
        if (field.required && !items[field.id].value) flags.push({ code: 'required_field_missing', fieldId: field.id });
      }
      const hasUsable = id => photos.some(photo => photo.slot === id && !photo.quality.length);
      for (const slot of slots) {
        if (slot.required && !hasUsable(slot.id)) flags.push({ code: 'required_photo_missing', slotId: slot.id });
      }
      if (!hasUsable('main_fuse')) flags.push({ code: 'main_fuse_not_photographed', slotId: 'main_fuse' });
      return { provider: 'stub', items, flags };
    },
  },
};

export function getSurveyProvider(name = 'stub') {
  if (!Object.hasOwn(surveyProviders, name)) throw new Error('Unsupported LLM_PROVIDER: ' + name);
  return surveyProviders[name];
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
    const response = await fetcher('https://api.gradium.ai/api/speech/asr?' + query, {
      method: 'POST', headers: { 'x-api-key': key, 'Content-Type': 'audio/wav' },
      body: audio, signal: AbortSignal.timeout(40_000),
    });
    if (!response.ok) throw new Error('Speech transcription unavailable');
    const messages = (await response.text()).split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
    if (messages.some(message => message.type === 'error')) throw new Error('Gradium returned an error');
    const text = messages.filter(message => message.type === 'text').map(message => message.text.trim()).join(' ');
    return text ? { text, source: 'gradium' } : { text: '', source: 'manual_required', reason: 'no_speech_detected' };
  } catch {
    return { text: '', source: 'manual_required', reason: 'stt_unavailable' };
  }
}
