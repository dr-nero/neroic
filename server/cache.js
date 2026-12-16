import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildSchema, extractSurvey, normalizePicks } from './extract.js';

export function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = key => path.join(dir, key + '.json');
  return {
    get(key) {
      try { return JSON.parse(readFileSync(file(key), 'utf8')); } catch { return undefined; }
    },
    set(key, value) { writeFileSync(file(key), JSON.stringify(value)); },
  };
}

export function memoryStore() {
  const map = new Map();
  return { get: key => map.get(key), set: (key, value) => { map.set(key, value); } };
}

export async function cachedExtract(text, optionList, { client, model, store }) {
  if (!text.trim()) {
    return { provider: client ? 'openai' : 'stub', model: client ? model : null, extractedAt: new Date().toISOString(), items: normalizePicks({}, optionList), cacheHit: false };
  }
  const provider = client ? 'openai' : 'stub';
  const key = createHash('sha256').update(provider + '\n' + model + '\n' + JSON.stringify(buildSchema(optionList)) + '\n' + text).digest('hex');
  const hit = store?.get(key);
  if (hit) return { ...hit, cacheHit: true };
  const result = await extractSurvey(text, optionList, { client, model });
  store?.set(key, result);
  return { ...result, cacheHit: false };
}
