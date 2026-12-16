export const list = { fields: [
  { id: 'heat', label: { en: 'Heating', de: 'Heizung' }, required: true, options: ['Gas boiler', 'Heat pump'] },
  { id: 'fuse', label: { en: 'Fuse', de: 'Sicherung' }, required: false, options: ['35 A', '63 A'] },
] };

export const fakeClient = reply => {
  const calls = [];
  return { calls, chat: { completions: { create: async args => { calls.push(args); return { choices: [{ message: { content: JSON.stringify(reply) } }] }; } } } };
};
