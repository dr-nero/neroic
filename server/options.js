import { fields } from './survey.js';

const choices = {
  household_size: ['1 person', '2 people', '3 people', '4 people', '5 or more people'],
  building_type: ['Detached', 'Semi-detached', 'Terraced', 'Multi-family'],
  roof_material: ['Clay tiles', 'Concrete tiles', 'Slate', 'Metal'],
  roof_pitch: ['Under 20°', '20-30°', '31-40°', 'Over 40°'],
  roof_tile_type: ['Frankfurt pan tile', 'Beaver tail', 'Flat tile', 'Other'],
  heating_type: ['Gas boiler', 'Oil boiler', 'Electric', 'Heat pump', 'District heating', 'Wood or pellet'],
  hot_water_cylinder: ['None', 'Under 150 L', '150-300 L', 'Over 300 L'],
  main_fuse_rating: ['35 A', '50 A', '63 A', '80 A', '100 A'],
  annual_consumption: ['Under 10000 kWh', '10000-20000 kWh', '20000-30000 kWh', 'Over 30000 kWh'],
  radiator_changes: ['None', 'Some radiators', 'All radiators'],
  heat_pump_space: ['Front garden', 'Back garden', 'Side wall', 'Roof', 'No suitable space'],
  battery_space: ['Utility room', 'Garage', 'Basement', 'No suitable space'],
};

export const defaultOptionList = {
  fields: fields.filter(field => choices[field.id]).map(field => ({
    id: field.id,
    label: { en: field.title[0], de: field.title[1] },
    required: field.required,
    options: choices[field.id],
  })),
};

const invalid = () => Object.assign(new Error('invalid_option_list'), { status: 400 });
const text = value => typeof value === 'string' ? value.trim() : '';

export function parseOptionList(input) {
  const rows = input?.fields;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 50) throw invalid();
  const seen = new Set();
  const list = rows.map(row => {
    const id = text(row?.id);
    const en = text(row?.label?.en);
    const de = text(row?.label?.de) || en;
    if (!/^[a-z0-9_]+$/.test(id) || seen.has(id) || !en) throw invalid();
    seen.add(id);
    const options = Array.isArray(row.options) ? row.options.map(text) : [];
    if (options.length === 0 || options.length > 30 || options.some(option => !option) || new Set(options).size !== options.length) throw invalid();
    return { id, label: { en, de }, required: row.required === true, options };
  });
  return { fields: list };
}
