const none = () => ({ value: null, quote: null });

export function buildSchema(optionList) {
  const properties = Object.fromEntries(optionList.fields.map(field => [field.id, {
    type: 'object',
    properties: {
      value: { type: ['string', 'null'], enum: [...field.options, null] },
      quote: { type: ['string', 'null'] },
    },
    required: ['value', 'quote'],
    additionalProperties: false,
  }]));
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export function normalizePicks(raw, optionList) {
  return Object.fromEntries(optionList.fields.map(field => {
    const row = raw?.[field.id];
    const ok = row && typeof row.value === 'string' && field.options.includes(row.value);
    return [field.id, ok ? { value: row.value, quote: typeof row.quote === 'string' ? row.quote : null } : none()];
  }));
}

export function stubExtract(text, optionList) {
  const lower = text.toLowerCase();
  const items = Object.fromEntries(optionList.fields.map(field => {
    const hits = field.options.filter(option => lower.includes(option.toLowerCase()));
    if (hits.length !== 1) return [field.id, none()];
    const at = lower.indexOf(hits[0].toLowerCase());
    return [field.id, { value: hits[0], quote: text.slice(at, at + hits[0].length) }];
  }));
  return { provider: 'stub', model: null, extractedAt: new Date().toISOString(), items };
}

const system = 'You extract facts from a home energy site-visit text (English or German) into a fixed survey. ' +
  'For each field pick exactly one of the listed options, or null when the text does not clearly state it. ' +
  'Never guess and never invent options. Put the exact supporting words from the text in "quote".';

export async function extractSurvey(text, optionList, { client, model }) {
  if (!client) return stubExtract(text, optionList);
  const schema = buildSchema(optionList);
  const response = await client.chat.completions.create({
    model,
    temperature: 0,
    response_format: { type: 'json_schema', json_schema: { name: 'survey', strict: true, schema } },
    messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
  });
  const raw = JSON.parse(response.choices[0].message.content);
  return { provider: 'openai', model, extractedAt: new Date().toISOString(), items: normalizePicks(raw, optionList) };
}
