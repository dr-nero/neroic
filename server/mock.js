import { randomUUID } from 'node:crypto';

export function pickTruth(optionList, random = Math.random) {
  const truth = Object.fromEntries(optionList.fields.map(field => [field.id, field.options[Math.floor(random() * field.options.length)]]));
  const ids = Object.keys(truth);
  for (let n = 0; n < Math.min(2, ids.length - 1); n++) truth[ids.splice(Math.floor(random() * ids.length), 1)[0]] = null;
  return truth;
}

export async function generateMock(optionList, { client, model, lang = 'en', random = Math.random }) {
  if (!client) throw Object.assign(new Error('openai_key_required'), { status: 503 });
  const truth = pickTruth(optionList, random);
  const facts = optionList.fields.filter(field => truth[field.id]).map(field => '- ' + field.label.en + ': ' + truth[field.id]);
  const silent = optionList.fields.filter(field => !truth[field.id]).map(field => field.label.en);
  const prompt = 'Write a realistic, synthetic transcript (150-300 words, language: ' + (lang === 'de' ? 'German' : 'English') +
    ') of a conversation between a heat pump installer and a homeowner during a site visit. ' +
    'Naturally state each of these facts:\n' + facts.join('\n') +
    '\nDo NOT mention anything about: ' + silent.join(', ') + '. Use fictional names and no real addresses. Output only the transcript.';
  const response = await client.chat.completions.create({ model, temperature: 0.9, messages: [{ role: 'user', content: prompt }] });
  const text = (response.choices[0].message.content || '').trim();
  return { title: 'Synthetic visit ' + randomUUID().slice(0, 6), text, truth };
}
