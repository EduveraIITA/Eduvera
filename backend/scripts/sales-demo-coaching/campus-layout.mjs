import assert from 'node:assert/strict';

// Illustrative dimensions for the fictional Aaroh centre. The coordinates are
// editable scene geometry, never surveyed dimensions or newly created places.
const site = { width: 50, height: 38, unit: 'metres' };
const buildingOutline = [[7, 6], [43, 6], [43, 26], [32, 26], [32, 27.4], [23.5, 27.4], [23.5, 26], [7, 26]];
const roomSpecs = [
  ['CLASS-101', 'GROUND', 'academic', [7.45, 6.45, 19.2, 15.3]],
  ['CLASS-102', 'GROUND', 'academic', [19.65, 6.45, 31.4, 15.3]],
  ['ADMIN', 'GROUND', 'administration', [31.85, 6.45, 42.55, 15.3]],
  ['WC-G', 'GROUND', 'generic', [7.45, 18.4, 14, 25.55]],
  ['COUNSELLING', 'GROUND', 'administration', [14.45, 18.4, 23.05, 25.55]],
  ['RECEPTION', 'GROUND', 'administration', [23.5, 18.4, 31.9, 26.95]],
  ['CLASS-201', 'FIRST', 'academic', [7.45, 6.45, 19.2, 15.3]],
  ['COMPUTER-TEST', 'FIRST', 'laboratory', [19.65, 6.45, 31.4, 15.3]],
  ['SELF-STUDY', 'FIRST', 'library', [31.85, 6.45, 42.55, 15.3]],
  ['STAFF', 'FIRST', 'administration', [7.45, 18.4, 16.6, 25.55]],
  ['PANTRY', 'FIRST', 'dining', [17.05, 18.4, 21.2, 25.55]],
  ['STORAGE', 'FIRST', 'generic', [21.65, 18.4, 25.8, 25.55]],
  ['WC-1', 'FIRST', 'generic', [26.25, 18.4, 31.9, 25.55]],
];
const point = ([x, y]) => ({ x, y });
const rect = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const round = n => Math.round(n * 1000) / 1000;
const furnitureSizes = {
  desk: [1.65, .72, .76], chair: [.48, .5, .9], computer: [.55, .32, .48],
  meeting_table: [2.6, 1.35, .76], cabinet: [1.2, .45, 1.7], printer: [.65, .6, .5],
  whiteboard: [2.4, .15, 1.2], projector: [.42, .3, .15], fire_extinguisher: [.35, .3, .65],
  toilet: [.55, .8, .75], washbasin: [.6, .48, .8], door: [1.1, 1.1, 2.1],
  equipment: [.65, .37, .4],
};

/** Build a deterministic editable map from the scoped current catalogue. No
 * identity is invented, no holding is duplicated and pooled stock stays in the
 * canonical room inventory. Visual furniture is independent from holdings. */
export function buildCampusLayout(spaces, holdings) {
  const activePlaces = spaces.filter(space => !space.status || space.status === 'active');
  const byCode = new Map(activePlaces.map(space => [space.code, space]));
  assert.equal(byCode.size, activePlaces.length, 'Campus place codes must be unique');
  const place = code => {
    const item = byCode.get(code);
    assert.ok(item?.id, `Missing current demo place ${code}`);
    return item;
  };
  const building = place('BUILDING'), ground = place('GROUND'), first = place('FIRST');
  assert.equal(building.kind, 'building');
  for (const floor of [ground, first]) {
    assert.equal(floor.kind, 'floor');
    assert.equal(floor.parent_space_id, building.id);
  }
  const rooms = new Map(roomSpecs.map(([code, floor, asset, box]) => {
    const room = place(code);
    assert.equal(room.parent_space_id, place(floor).id, `Unexpected parent of ${code}`);
    return [code, { code, floor, asset, box, space: room }];
  }));
  const elements = [], ids = new Set(), mappedHoldings = new Set();
  const records = holdings.filter(holding => holding.state !== 'retired');
  assert.equal(new Set(records.map(holding => holding.id)).size, records.length, 'Duplicate resource records');
  const activeRoomIds = new Set([...rooms.values()].map(room => room.space.id).concat(ground.id, first.id));
  for (const holding of records) {
    assert.ok(activeRoomIds.has(holding.space_id), `Resource ${holding.asset_tag ?? holding.name} is outside the mapped demo floor plan`);
    assert.ok(['individual', 'pooled'].includes(holding.tracking_mode), `Unknown tracking mode for ${holding.name}`);
  }

  function add(id, kind, label, coordinates, extra = {}) {
    assert.ok(!ids.has(id), `Duplicate drawing ID ${id}`);
    ids.add(id);
    const type = ['building', 'room', 'surface'].includes(kind) ? 'polygon' : ['road', 'path'].includes(kind) ? 'polyline' : 'point';
    const points = coordinates.map(([x, y]) => {
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= site.width && y >= 0 && y <= site.height, `Invalid ${id} coordinate`);
      return point([round(x), round(y)]);
    });
    const element = { id, kind, label, geometry: { type, points }, space_id: null, floor_id: null, review_state: 'reviewed', ...extra };
    elements.push(element);
    return element;
  }
  const surface = (id, label, box, asset, material) => add(id, 'surface', label, rect(box), { asset_key: asset, material });
  const path = (id, label, coordinates, width, asset = 'paving', material = 'paving', height) =>
    add(id, 'path', label, coordinates, { asset_key: asset, material, width, ...(height === undefined ? {} : { height }) });
  const tree = (id, label, x, y, asset, width, height) => add(id, 'tree', label, [[x, y]], { asset_key: asset, material: 'grass', width, height });
  const outdoor = (id, label, x, y, asset, width, height, material, rotation = 0) =>
    add(id, 'fixture', label, [[x, y]], { asset_key: asset, width, height, material, rotation_deg: rotation });

  // A modest two-storey coaching building, paved entrance, small parking
  // forecourt and green waiting garden. All planting and street furniture are
  // illustrative surface features with no canonical resource or place IDs.
  surface('site-lawn', 'Campus garden', [1.2, 1.2, 48.8, 35.2], 'grass', 'grass');
  add('street', 'road', 'Approach road', [[0, 36.7], [50, 36.7]], { asset_key: 'generic', material: 'asphalt', width: 2.5 });
  path('boundary', 'Campus boundary', [[1.2, 28.4], [1.2, 1.2], [48.8, 1.2], [48.8, 35.2], [30.6, 35.2]], .3, 'boundary_wall', 'concrete', 1.25);
  path('boundary-front', 'Front boundary', [[24.8, 35.2], [14.8, 35.2]], .3, 'boundary_wall', 'concrete', 1.25);
  surface('parking', 'Visitor parking', [2.2, 29.3, 14.4, 35.2], 'parking', 'asphalt');
  surface('arrival-court', 'Entrance forecourt', [17.2, 26.3, 35.1, 34.8], 'paving', 'paving');
  path('entry-walk', 'Main entrance walk', [[27.7, 35.2], [27.7, 30.4], [27.7, 27.15]], 3.4);
  path('parking-walk', 'Parking walkway', [[14.6, 32.1], [17.2, 32.1], [27.7, 32.1]], 1.5);
  path('garden-walk', 'Quiet garden walkway', [[35.1, 32.1], [39.5, 32.1], [45.4, 32.1], [45.4, 26.4]], 1.4);
  path('west-side-walk', 'Building side walk', [[6.0, 29.3], [5.7, 27.1], [5.7, 5.1], [43.7, 5.1]], 1.15);
  surface('flower-west', 'Entry flower bed', [8, 26.7, 14.5, 28.5], 'flower_bed', 'grass');
  surface('flower-east', 'Garden flower bed', [35.8, 27, 42.8, 28.8], 'flower_bed', 'grass');
  surface('garden-sitting', 'Garden sitting area', [37.1, 30, 43.6, 34.5], 'paving', 'paving');
  outdoor('main-gate', 'Illustrative entrance gate', 27.7, 35.2, 'gate', 5.5, 2.2, 'metal');
  for (const [index, x, y] of [[1, 20.5, 28.2], [2, 34.1, 33.6], [3, 44.4, 31.1], [4, 3.1, 27.4]]) {
    outdoor(`lamp-${index}`, 'Outdoor lighting', x, y, 'lamp', .8, 3.4, 'metal');
  }
  outdoor('bench-1', 'Waiting bench', 19.4, 27.7, 'bench', 2.1, .85, 'wood');
  outdoor('bench-2', 'Garden bench', 39.2, 30.5, 'bench', 2.0, .85, 'wood');
  outdoor('bench-3', 'Garden bench', 42.5, 32.4, 'bench', 2.0, .85, 'wood', 90);
  for (const [index, x, y, width, height] of [[1, 3.5, 4.3, 4.2, 5.6], [2, 13, 3.1, 3.6, 5.4], [3, 25, 3.2, 3.6, 5.8], [4, 37, 3.2, 3.8, 5.4], [5, 46.3, 4.2, 4, 5.9], [6, 46.0, 19.8, 3.8, 5.2], [7, 46.6, 34.0, 3.6, 5.4], [8, 3.4, 18.7, 3.7, 5.6]]) {
    tree(`tree-${index}`, 'Shade tree', x, y, 'tree_broadleaf', width, height);
  }
  for (const [index, x, y] of [[1, 15.9, 27.6], [2, 35.2, 27.4], [3, 46.6, 11.2], [4, 3.7, 11.2]]) {
    tree(`palm-${index}`, 'Palm', x, y, 'tree_palm', 2.6, 5.8);
  }
  for (const [index, x, y] of [[1, 9.2, 27.6], [2, 11.2, 27.6], [3, 13.3, 27.6], [4, 37.0, 27.9], [5, 39.0, 27.9], [6, 41.2, 27.9], [7, 47.1, 25.2], [8, 3.3, 23.6]]) {
    tree(`shrub-${index}`, 'Garden shrubs', x, y, 'shrub', 1.1, .75);
  }
  add('aaroh-centre', 'building', building.name, buildingOutline, {
    asset_key: 'academic', material: 'neutral', roof: 'flat', levels: 2, height: 7.2, space_id: building.id,
  });

  const roomId = code => `room-${code.toLowerCase()}`;
  for (const room of rooms.values()) {
    add(roomId(room.code), 'room', room.space.name, rect(room.box), {
      asset_key: room.asset, material: 'neutral', space_id: room.space.id, floor_id: place(room.floor).id, parent_element_id: 'aaroh-centre',
    });
  }
  for (const floor of ['GROUND', 'FIRST']) {
    const floorId = place(floor).id;
    add(`corridor-${floor.toLowerCase()}`, 'surface', `${place(floor).name} circulation`, rect([7.45, 15.75, 42.55, 18]), {
      asset_key: 'paving', material: 'paving', space_id: floorId, floor_id: floorId, parent_element_id: 'aaroh-centre',
    });
    // The diagram shows shared circulation, without declaring reviewed walking
    // routes or physical accessibility facts for the fictional building.
    add(`landing-${floor.toLowerCase()}`, 'surface', 'Stair landing (illustrative)', rect([32.25, 18.4, 35.8, 23]), {
      asset_key: 'paving', material: 'paving', floor_id: floorId, parent_element_id: 'aaroh-centre',
    });
  }

  function indoor(code, id, label, asset, x, y, extra = {}) {
    const room = rooms.get(code), space = place(code), floor = room?.floor ?? code;
    const [width, depth, height] = furnitureSizes[asset] ?? [];
    assert.ok(width && depth && height, `Unsupported indoor asset ${asset}`);
    if (room) {
      const [x1, y1, x2, y2] = room.box;
      assert.ok(x > x1 && x < x2 && y > y1 && y < y2, `Fixture ${id} leaves its room ${code}`);
    } else {
      assert.ok(['GROUND', 'FIRST'].includes(code) && x > 7.45 && x < 42.55 && y > 15.75 && y < 18, `Fixture ${id} leaves its floor corridor`);
    }
    return add(id, 'fixture', label, [[x, y]], {
      asset_key: asset, material: ['desk', 'meeting_table', 'cabinet', 'door'].includes(asset) ? 'wood' : 'metal',
      width, depth, height, space_id: extra.holding_id ? space.id : null, floor_id: place(floor).id,
      parent_element_id: room ? roomId(code) : 'aaroh-centre', ...extra,
    });
  }
  const visual = (code, id, label, asset, x, y, extra) => indoor(code, `visual-${code.toLowerCase()}-${id}`, label, asset, x, y, extra);
  function linked(code, holding, asset, x, y, extra) {
    assert.equal(holding.space_id, place(code).id, 'Fixture must use the holding’s actual room or floor');
    assert.ok(!mappedHoldings.has(holding.id), `Duplicate fixture for ${holding.asset_tag ?? holding.name}`);
    mappedHoldings.add(holding.id);
    return indoor(code, `resource-${holding.id}`, holding.name, asset, x, y, { ...extra, holding_id: holding.id });
  }
  const at = code => records.filter(holding => holding.space_id === place(code).id);
  const group = (code, family) => at(code).filter(holding => holding.tracking_mode === 'individual' && holding.asset_tag?.startsWith(`AAR-${family}-`)).sort((a, b) => a.asset_tag.localeCompare(b.asset_tag, undefined, { numeric: true }));
  const pooled = (code, name) => at(code).find(holding => holding.tracking_mode === 'pooled' && holding.name === name)?.quantity ?? 0;
  for (const room of rooms.values()) {
    const { code, box: [x1, y1, x2, y2] } = room;
    const north = y1 < 15;
    const doorX = x1 + Math.min(1.25, (x2 - x1) / 2);
    visual(code, 'door', `${room.space.name} door`, 'door', doorX, north ? y2 - .5 : y1 + .5, { rotation_deg: north ? 180 : 0 });
    for (const [i, holding] of group(code, 'AC').entries()) linked(code, holding, 'equipment', i % 2 === 0 ? x2 - .6 : x1 + .65, y1 + .48, { width: .9, depth: .3, height: .32 });
    for (const [i, holding] of group(code, 'CCTV').entries()) linked(code, holding, 'equipment', x2 - .55 - i * .7, y2 - .55, { width: .24, depth: .24, height: .22 });
    for (const [i, holding] of group(code, 'EXT').entries()) linked(code, holding, 'fire_extinguisher', doorX + .95 + i * .5, north ? y2 - .4 : y1 + .4);
    for (const [i, holding] of group(code, 'BOARD').entries()) linked(code, holding, 'whiteboard', (x1 + x2) / 2 + i * 2.7, y1 + .3);
    for (const [i, holding] of group(code, 'PROJECTOR').entries()) linked(code, holding, 'projector', (x1 + x2) / 2 + i * .8, y1 + 1.1);
  }

  // Shared student desks and chairs are visual representations of the actual
  // pooled quantities. They intentionally have no individual holding IDs.
  for (const code of ['CLASS-101', 'CLASS-102', 'CLASS-201', 'COMPUTER-TEST', 'SELF-STUDY']) {
    const { box: [x1, y1, x2, y2] } = rooms.get(code);
    const desks = pooled(code, 'Student desks'), chairs = pooled(code, 'Student chairs');
    assert.equal(chairs, desks * 2, `${code} needs the demo’s two-chair desk arrangement`);
    const pcs = group(code, 'PC');
    if (code === 'COMPUTER-TEST') assert.equal(pcs.length, chairs, 'Computer test stations must match the actual seats');
    const columns = 3, rows = Math.ceil(desks / columns);
    for (let i = 0; i < desks; i++) {
      const col = i % columns, row = Math.floor(i / columns);
      const x = x1 + 2 + col * (x2 - x1 - 4) / 2;
      const y = y1 + 2.15 + row * (y2 - y1 - 3.9) / Math.max(1, rows - 1);
      visual(code, `desk-${i + 1}`, `Shared student desk ${i + 1}`, 'desk', x, y);
      for (const [seat, dx] of [-.44, .44].entries()) {
        visual(code, `chair-${i * 2 + seat + 1}`, `Student chair ${i * 2 + seat + 1}`, 'chair', x + dx, y + .7);
        if (pcs[i * 2 + seat]) linked(code, pcs[i * 2 + seat], 'computer', x + dx, y - .08);
      }
    }
    if (code !== 'SELF-STUDY') visual(code, 'teaching-desk', 'Illustrative teaching desk', 'desk', x1 + 1.3, y1 + 1.27, { width: 1.25, depth: .65 });
  }
  const library = rooms.get('SELF-STUDY').box;
  const shelfQuantity = pooled('SELF-STUDY', 'Library reference books');
  const shelves = 4;
  for (let i = 0; i < shelves; i++) {
    const count = Math.floor(shelfQuantity / shelves) + (i < shelfQuantity % shelves ? 1 : 0);
    visual('SELF-STUDY', `reference-shelf-${i + 1}`, `Reference shelving (${count} books represented)`, 'cabinet', library[2] - .28, library[1] + 1.1 + i * 1.8, { rotation_deg: 90, width: 1.5 });
  }
  for (const [i, holding] of group('SELF-STUDY', 'BOOK').entries()) {
    linked('SELF-STUDY', holding, 'equipment', library[0] + .34 + Math.floor(i / 5) * .38, library[1] + 1.5 + i % 5 * .46, { width: .24, depth: .14, height: .25 });
  }
  // Office and staff room equipment sits at its recorded room's illustrative
  // desks. Existing resource IDs drive the item count and names.
  for (const code of ['ADMIN', 'RECEPTION', 'STAFF']) {
    const [x1, y1, x2] = rooms.get(code).box;
    const pcs = group(code, 'PC');
    for (const [i, holding] of pcs.entries()) {
      const x = x1 + (x2 - x1) * (i + 1) / (pcs.length + 1), y = y1 + 2.4;
      visual(code, `desk-${i + 1}`, 'Illustrative office desk', 'desk', x, y);
      visual(code, `chair-${i + 1}`, 'Illustrative office chair', 'chair', x, y + .75);
      linked(code, holding, 'computer', x, y - .06);
    }
    for (const [i, holding] of group(code, 'PRINTER').entries()) {
      const x = x2 - 1.2 - i * 1.2, y = y1 + 4.7;
      visual(code, `printer-table-${i + 1}`, 'Illustrative printer table', 'desk', x, y, { width: 1, depth: .8 });
      linked(code, holding, 'printer', x, y);
    }
  }
  const addMeeting = (code, seats = 4) => {
    const [x1, y1, x2, y2] = rooms.get(code).box;
    const x = (x1 + x2) / 2, y = (y1 + y2) / 2 + .85;
    visual(code, 'meeting-table', 'Illustrative meeting table', 'meeting_table', x, y);
    for (let i = 0; i < seats; i++) visual(code, `meeting-chair-${i + 1}`, 'Illustrative meeting chair', 'chair', x + (i % 2 === 0 ? -.8 : .8), y + (i < 2 ? -1.02 : 1.02), { rotation_deg: i < 2 ? 180 : 0 });
  };
  addMeeting('COUNSELLING');
  addMeeting('STAFF');
  visual('RECEPTION', 'waiting-bench-1', 'Illustrative visitor seating', 'desk', 25.35, 24.75, { width: 2.8, depth: .65 });
  visual('RECEPTION', 'visitor-chair-1', 'Illustrative visitor chair', 'chair', 25.0, 24.7);
  visual('RECEPTION', 'visitor-chair-2', 'Illustrative visitor chair', 'chair', 25.8, 24.7);
  visual('RECEPTION', 'visitor-chair-3', 'Illustrative visitor chair', 'chair', 26.6, 24.7);
  for (const code of ['WC-G', 'WC-1']) {
    const [x1, y1] = rooms.get(code).box;
    for (let i = 0; i < 3; i++) {
      visual(code, `toilet-${i + 1}`, 'Illustrative toilet', 'toilet', x1 + 1 + i * 1.4, y1 + 5.2);
      visual(code, `washbasin-${i + 1}`, 'Illustrative washbasin', 'washbasin', x1 + 1 + i * 1.4, y1 + 2.1);
    }
  }
  for (const [code, label] of [['PANTRY', 'Illustrative pantry cabinet'], ['STORAGE', 'Illustrative storage cabinet']]) {
    const [x1, y1] = rooms.get(code).box;
    for (let i = 0; i < 3; i++) visual(code, `cabinet-${i + 1}`, label, 'cabinet', x1 + .28, y1 + 1.8 + i * 1.6, { rotation_deg: 90 });
  }
  for (const code of ['GROUND', 'FIRST']) {
    for (const [i, holding] of group(code, 'EXT').entries()) linked(code, holding, 'fire_extinguisher', 12.3 + i * 23.2, 17.64);
    for (const [i, holding] of group(code, 'CCTV').entries()) linked(code, holding, 'equipment', 8.1 + i * 33.7, 16.15, { width: .24, depth: .24, height: .22 });
  }
  const individuals = records.filter(holding => holding.tracking_mode === 'individual');
  assert.equal(mappedHoldings.size, individuals.length, `Missing individual fixtures: ${individuals.filter(holding => !mappedHoldings.has(holding.id)).map(holding => holding.asset_tag ?? holding.name).join(', ')}`);
  return {
    schema_version: 1, name: 'Aaroh Learning Centre • Nagpur', bounds: site,
    source: { kind: 'manual', label: 'Illustrative Aaroh learning centre plan', notes: 'Synthetic demo drawing. Dimensions, landscaping and individual equipment placement are illustrative; canonical rooms, resource identities and inventory quantities are linked to existing campus records. No physical survey or reviewed navigation route is claimed.' },
    elements,
  };
}
