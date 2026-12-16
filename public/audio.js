const formats = [
  ['audio/wav', ['audio/x-wav', 'audio/wave', 'audio/vnd.wave'], ['wav', 'wave']],
  ['audio/webm', [], ['webm']],
  ['audio/mp4', ['audio/x-m4a'], ['m4a', 'mp4']],
  ['audio/mpeg', ['audio/mp3'], ['mp3']],
  ['audio/ogg', ['audio/opus', 'application/ogg'], ['ogg', 'oga', 'opus']],
  ['audio/aac', ['audio/x-aac'], ['aac']],
  ['audio/flac', ['audio/x-flac'], ['flac']],
];

export const audioAccept = formats.flatMap(([mime, aliases, extensions]) =>
  [mime, ...aliases, ...extensions.map(extension => '.' + extension)]).join(',');

export function detectAudioType(bytes, mime = '', filename = '') {
  const ascii = (text, offset = 0) => [...text].every((character, i) => bytes[offset + i] === character.charCodeAt(0));
  const claimed = mime.split(';')[0].trim().toLowerCase();
  const extension = filename.toLowerCase().split('.').at(-1);
  let detected;
  if (ascii('RIFF') && ascii('WAVE', 8)) detected = 'audio/wav';
  else if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) detected = 'audio/webm';
  else if (ascii('ftyp', 4) && bytes.length >= 12) detected = 'audio/mp4';
  else if (ascii('OggS')) detected = 'audio/ogg';
  else if (ascii('fLaC')) detected = 'audio/flac';
  else if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) detected = 'audio/aac';
  else if (ascii('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06))) detected = 'audio/mpeg';
  const format = formats.find(([type]) => type === detected);
  if (!format) return null;
  const [type, aliases, extensions] = format;
  if (claimed && claimed !== 'application/octet-stream' && claimed !== type && !aliases.includes(claimed)) return null;
  if (filename && (!filename.includes('.') || !extensions.includes(extension))) return null;
  return type;
}
