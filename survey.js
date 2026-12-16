export const segments = [
  ['1.1', 'Initial Survey', 'Ersterfassung'],
  ['2.1', 'Site & Customer', 'Standort & Kunde'],
  ['2.2', 'Property & Construction', 'Gebäude & Bauweise'],
  ['2.3', 'Boiler & DHW', 'Heizung & Warmwasser'],
  ['2.4', 'Cylinder & Electrics', 'Speicher & Elektrik'],
  ['2.5', 'Expenditure & Heating', 'Verbrauch & Heizung'],
  ['2.6', 'Meter Point Admin', 'Zählpunktdaten'],
  ['2.7', 'Radiator changes', 'Heizkörper-Änderungen'],
  ['2.8', 'Photographs & Files', 'Fotos & Dateien'],
];

export const roomTypes = {
  outside: ['Exterior', 'Außenbereich'],
  entry: ['Entry', 'Eingang'],
  utility: ['Utility room', 'Technikraum'],
  living: ['Living area', 'Wohnbereich'],
  loft: ['Loft', 'Dachboden'],
};

export const slots = [
  ['main_house_front', '1.1', 'outside', 'Main House Front', 'Hausvorderseite', true],
  ['main_house_back', '1.1', 'outside', 'Main House Back', 'Hausrückseite'],
  ['scaffolding_site', '1.1', 'outside', 'Scaffolding Site', 'Gerüststellfläche'],
  ['site_access_point', '1.1', 'entry', 'Site Access Point', 'Grundstückszugang'],
  ['loft_access', '1.1', 'loft', 'Loft Access', 'Dachbodenzugang'],
  ['electric_meter_equipment', '1.1', 'utility', 'Electric Meter Equipment', 'Zähleranlage'],
  ['electric_meter_position', '1.1', 'utility', 'Electric Meter Position', 'Zählerposition'],
  ['internal_roof_structure', '1.1', 'loft', 'Internal Roof Structure', 'Dachkonstruktion innen'],
  ['roof_overview', '1.1', 'outside', 'Roof overview', 'Dachübersicht'],
  ['main_fuse', '2.8', 'utility', 'Main fuse close-up', 'Hauptsicherung – Nahaufnahme'],
  ['heating_system', '2.8', 'utility', 'Current heating system', 'Bestehendes Heizsystem'],
  ['heat_pump_location', '2.8', 'outside', 'Proposed heat pump location', 'Geplanter Wärmepumpenstandort'],
  ['radiators', '2.8', 'living', 'Radiators', 'Heizkörper'],
].map(([id, segment, room, en, de, required = false]) => ({ id, segment, room, title: [en, de], required }));

export const fields = [
  ['site_address', '2.1', 'entry', 'Site address', 'Objektadresse', true],
  ['household_size', '2.1', 'living', 'Occupants', 'Personen im Haushalt', true],
  ['building_type', '2.2', 'outside', 'Building type', 'Gebäudetyp', true],
  ['roof_material', '1.1', 'outside', 'Roof material', 'Dachmaterial', true, 'roof_overview'],
  ['roof_pitch', '1.1', 'outside', 'Roof pitch', 'Dachneigung', false, 'roof_overview'],
  ['roof_tile_type', '1.1', 'outside', 'Roof tile type', 'Dachziegeltyp', false, 'roof_overview'],
  ['heating_type', '2.3', 'utility', 'Existing heating', 'Bestehende Heizung', true, 'heating_system'],
  ['hot_water_cylinder', '2.4', 'utility', 'Hot-water cylinder', 'Warmwasserspeicher'],
  ['main_fuse_rating', '2.4', 'utility', 'Main fuse rating', 'Nennstrom der Hauptsicherung', true, 'main_fuse'],
  ['annual_consumption', '2.5', 'utility', 'Annual heating consumption', 'Jährlicher Heizverbrauch'],
  ['meter_id', '2.6', 'utility', 'Meter number', 'Zählernummer', false, 'electric_meter_equipment'],
  ['radiator_changes', '2.7', 'living', 'Radiator changes needed', 'Nötige Heizkörperänderungen', false, 'radiators'],
  ['heat_pump_space', '2.8', 'outside', 'Heat pump location', 'Wärmepumpenstandort', false, 'heat_pump_location'],
  ['battery_space', '2.4', 'utility', 'Battery space', 'Batteriestellplatz'],
].map(([id, segment, room, en, de, required = false, slot = null]) => ({ id, segment, room, title: [en, de], required, slot }));

export function rankRooms(rooms) {
  const pending = [...rooms];
  const order = [];
  let current = pending.find(room => room.type === 'outside') ?? pending.find(room => room.type === 'entry') ?? pending[0];
  while (current) {
    order.push(current);
    pending.splice(pending.indexOf(current), 1);
    const cost = room => Math.abs(room.floor - current.floor) * 3 + Math.hypot(room.x - current.x, room.y - current.y);
    current = pending.reduce((best, room) => !best || cost(room) < cost(best) ? room : best, null);
  }
  return order;
}
