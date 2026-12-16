export function textDelta(oldText, newText) {
  if (newText === oldText) return '';
  if (newText.startsWith(oldText)) return newText.slice(oldText.length).trim();
  return null;
}

export function mergePicks(oldItems, newItems, { from, at }) {
  const merged = { ...oldItems };
  for (const [id, item] of Object.entries(newItems)) {
    if (item?.value) merged[id] = { value: item.value, quote: item.quote ?? null, from, at };
    else merged[id] ??= { value: null, quote: null, from, at };
  }
  return merged;
}

export function changedFields(oldList, newList) {
  const before = new Map(oldList.fields.map(field => [field.id, field]));
  const now = new Map(newList.fields.map(field => [field.id, field]));
  const sig = field => JSON.stringify([field.label, field.options]);
  return {
    added: [...now.keys()].filter(id => !before.has(id)),
    changed: [...now.keys()].filter(id => before.has(id) && sig(before.get(id)) !== sig(now.get(id))),
    removed: [...before.keys()].filter(id => !now.has(id)),
  };
}
