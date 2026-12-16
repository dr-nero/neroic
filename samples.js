import { readFile } from 'node:fs/promises';

export const sampleIds = ['home-1', 'home-2', 'home-3'];

export async function loadSample(id, processImage) {
  const directory = new URL('./samples/' + id + '/', import.meta.url);
  const read = (name, encoding) => readFile(new URL(name, directory), encoding);
  const { photos, expected } = JSON.parse(await read('sample.json', 'utf8'));
  return {
    transcript: (await read('transcript.txt', 'utf8')).trim(),
    photos: await Promise.all(photos.map(async photo => ({ ...photo, ...await processImage(await read(photo.file), 1800) }))),
    expected,
  };
}

export async function scoreSamples(processImage, provider) {
  const result = { homes: [], fields: { correct: 0, total: 0 }, photos: { correct: 0, total: 0 } };
  const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : value;
  for (const id of sampleIds) {
    const { transcript, photos, expected } = await loadSample(id, processImage);
    const visit = { address: 'Sample Home ' + id.at(-1), transcript,
      photos: photos.map(photo => ({ id: photo.file, slot: photo.slot, quality: photo.issues, observation: '' })) };
    if (provider.pending?.(visit)) await provider.enrich(visit, photo => photos.find(row => row.file === photo.id).jpg);
    const survey = await provider.extract(visit);
    const checks = Object.entries(expected).map(([fieldId, reference]) => {
      const item = survey.items[fieldId];
      const status = survey.flags.some(flag => flag.code === 'conflict' && flag.fieldId === fieldId) ? 'conflict'
        : item.value === null ? 'missing' : 'filled';
      const correct = status === reference.status && normalize(item.value) === normalize(reference.value);
      return { fieldId, correct, expected: reference, actual: { status, value: item.value } };
    });
    const photoChecks = photos.map(photo => ({ file: photo.file, correct: !photo.issues.length === photo.expectedUsable,
      expectedUsable: photo.expectedUsable, issues: photo.issues }));
    result.fields.correct += checks.filter(check => check.correct).length;
    result.fields.total += checks.length;
    result.photos.correct += photoChecks.filter(check => check.correct).length;
    result.photos.total += photoChecks.length;
    result.homes.push({ id, checks, photoChecks });
  }
  return result;
}
