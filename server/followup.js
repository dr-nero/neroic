export function followUps(items, optionList) {
  return optionList.fields.filter(field => !items?.[field.id]?.value).map(field => ({
    fieldId: field.id,
    required: field.required,
    question: { en: 'What is the ' + field.label.en + '?', de: 'Wie lautet: ' + field.label.de + '?' },
    options: field.options,
  }));
}

export const isReady = list => !list.some(row => row.required);

export function visitStatus({ finalizedAt }, list) {
  if (finalizedAt) return 'finalized';
  return isReady(list) ? 'ready' : 'needs_followup';
}

export const canFinalize = status => status === 'ready';

export function appendAnswer(text, field, answer) {
  const clean = typeof answer === 'string' ? answer.trim().slice(0, 500) : '';
  if (!clean) throw Object.assign(new Error('answer_required'), { status: 400 });
  return text + '\n\nFollow-up - ' + field.label.en + ': ' + clean;
}

export function scorePicks(items, truth) {
  const ids = Object.keys(truth);
  const correct = ids.filter(id => (items?.[id]?.value ?? null) === truth[id]).length;
  return { correct, total: ids.length };
}
