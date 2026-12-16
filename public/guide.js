// Maps what the installer says while recording to the step the copilot should open.
const intent = /\b(photos?|pictures?|pic|shot|snap|capture|camera|look|let'?s|now|next|show|here)\b|foto|bild|aufnahme|kamera|schau|jetzt|nächste|zeig|hier/i;
const subjects = [
  ['heat_pump_location', /heat ?pump|outdoor unit|wärmepumpe|außengerät/i],
  ['internal_roof_structure', /roof structure|rafters?|sparren|dachstuhl|dachkonstruktion/i],
  ['loft_access', /\bloft\b|\battic\b|dachboden|dachluke/i],
  ['electric_meter_position', /meter position|where the meter|zählerposition|zählerplatz/i],
  ['electric_meter_equipment', /\bmeter (cabinet|box|equipment)|\b(the|electric|electricity) meter\b|zähler/i],
  ['main_fuse', /\bfuses?\b|sicherung/i],
  ['radiators', /radiators?\b|heizkörper/i],
  ['heating_system', /boiler|\bheating\b|heizung|kessel|therme/i],
  ['scaffolding_site', /scaffold|gerüst/i],
  ['site_access_point', /site access|access point|driveway|zugang|zufahrt|einfahrt/i],
  ['main_house_back', /back of the house|rear of the house|house back|rückseite/i],
  ['main_house_front', /front of the house|house front|vorderseite|hausfront/i],
  ['roof_overview', /\broof\b|dach(?!boden|stuhl|konstruktion|luke)/i],
];

// `recent` carries the intent ("let's take a photo of…"), `fresh` is only what was said since the last jump.
export function spokenSlot(recent, fresh = recent) {
  if (!intent.test(recent)) return null;
  return subjects.find(([, pattern]) => pattern.test(fresh))?.[0] ?? null;
}

export const wantsPhoto = text => /\b(photos?|pictures?|pic|shot|snap|camera)\b|foto|bild|aufnahme|kamera/i.test(text);
