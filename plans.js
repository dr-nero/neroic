// Mock floor plans for the sample visits, so the walkthrough route can be shown without a customer blueprint.
const W = 1200, H = 800, top = 96, height = 450, width = 350, gap = 35, left = 40;
const layouts = {
  'home-1': [
    ['Basement', -1, [['Boiler room', 0, 0, .55, .5, 'utility'], ['Cellar', .55, 0, .45, .5], ['Laundry', 0, .5, .4, .5], ['Stairs', .4, .5, .2, .5], ['Storage', .6, .5, .4, .5]]],
    ['Ground floor', 0, [['Living room', 0, 0, .6, .55, 'living'], ['Kitchen', .6, 0, .4, .55], ['Hallway', 0, .55, .45, .45, 'entry'], ['Stairs', .45, .55, .2, .45], ['WC', .65, .55, .35, .45]]],
    ['Loft', 1, [['Attic', 0, 0, 1, .6, 'loft'], ['Loft hatch', 0, .6, .35, .4], ['Storage', .35, .6, .65, .4]]],
  ],
  'home-2': [
    ['Side annex', 0, [['Utility room', 0, 0, 1, .45, 'utility'], ['Workshop', 0, .45, 1, .55]]],
    ['Ground floor', 0, [['Kitchen', 0, 0, .45, .5], ['Living / dining', .45, 0, .55, .5, 'living'], ['Entrance hall', 0, .5, .5, .5, 'entry'], ['Stairs', .5, .5, .2, .5], ['Bath', .7, .5, .3, .5]]],
    ['Loft', 1, [['Loft', 0, 0, .65, 1, 'loft'], ['Bedroom', .65, 0, .35, .55], ['Loft hatch', .65, .55, .35, .45]]],
  ],
  'home-3': [
    ['Basement', -1, [['Cellar', 0, 0, .5, .45], ['Meter & boiler', .5, 0, .5, .45, 'utility'], ['Stairs', 0, .45, .25, .55], ['Hobby room', .25, .45, .75, .55]]],
    ['Ground floor', 0, [['Kitchen', 0, 0, .6, .4], ['Stairs', .6, 0, .4, .4], ['Living room', 0, .4, .45, .6, 'living'], ['Entrance', .45, .4, .3, .6, 'entry'], ['WC', .75, .4, .25, .6]]],
    ['Loft', 1, [['Roof space', 0, 0, 1, .55, 'loft'], ['Study', 0, .55, .55, .45], ['Loft hatch', .55, .55, .45, .45]]],
  ],
};

export function floorPlan(id) {
  const levels = layouts[id] ?? layouts['home-1'];
  const rooms = [{ name: 'Street side · house and roof', type: 'outside', floor: 0, x: .5, y: .89 }];
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" font-family="Helvetica,Arial,sans-serif">' +
    '<rect width="' + W + '" height="' + H + '" fill="#f7f9fb"/><defs><pattern id="g" width="25" height="25" patternUnits="userSpaceOnUse">' +
    '<path d="M25 0H0V25" fill="none" stroke="#dfe7ee"/></pattern></defs><rect width="' + W + '" height="' + H + '" fill="url(#g)"/>' +
    '<text x="' + left + '" y="46" font-size="26" font-weight="700" fill="#24415c">Floor plan · mock-up for demonstration</text>' +
    '<text x="' + (W - left) + '" y="46" font-size="17" fill="#6c8196" text-anchor="end">not to scale</text>';
  levels.forEach(([title, floor, cells], index) => {
    const x0 = left + index * (width + gap);
    svg += '<text x="' + x0 + '" y="' + (top - 12) + '" font-size="19" font-weight="700" fill="#24415c">' + title + '</text>';
    for (const [name, x, y, w, h, type] of cells) {
      const rx = x0 + x * width, ry = top + y * height, rw = w * width, rh = h * height;
      svg += '<rect x="' + rx + '" y="' + ry + '" width="' + rw + '" height="' + rh + '" fill="' + (type ? '#eaf2f8' : '#fff') + '" stroke="#24415c" stroke-width="4"/>' +
        (name === 'Stairs' ? Array.from({ length: 7 }, (_, i) => '<path d="M' + (rx + 6) + ' ' + (ry + (i + 1) * rh / 8) + 'h' + (rw - 12) + '" stroke="#8aa0b5" stroke-width="2"/>').join('') : '') +
        '<text x="' + (rx + rw / 2) + '" y="' + (ry + (type ? 30 : rh / 2 + 5)) + '" font-size="15" fill="#24415c" text-anchor="middle">' + name.replace('&', '&amp;') + '</text>';
      if (type) rooms.push({ name, type, floor, x: (rx + rw / 2) / W, y: (ry + rh / 2 + 12) / H });
    }
    svg += '<rect x="' + x0 + '" y="' + top + '" width="' + width + '" height="' + height + '" fill="none" stroke="#24415c" stroke-width="8"/>';
  });
  svg += '<rect x="' + left + '" y="590" width="' + (W - 2 * left) + '" height="150" fill="#eef4ea" stroke="#7d977a" stroke-width="3" stroke-dasharray="10 7"/>' +
    '<text x="' + (left + 16) + '" y="620" font-size="17" font-weight="700" fill="#4a6647">Outside · street side, driveway, garden</text>' +
    '<text x="' + (W - left - 16) + '" y="725" font-size="15" fill="#4a6647" text-anchor="end">proposed heat pump location: garden side</text></svg>';
  return { svg, rooms };
}
