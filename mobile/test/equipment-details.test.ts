import { resourceIconCodes } from '../../packages/contracts/src/resource-icons';
import { productIconDefinitions } from '../src/ui/icon-semantics';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusResourceHolding, CampusResourceType, CampusSpace } from '../../packages/contracts/src/institution';
import { confirmsEquipmentDetails, equipmentCatalogueRows, equipmentDetailsBody, equipmentMaintenanceSummary, equipmentIcon, resourceTypeRows } from '../src/lib/equipment-details';

test('equipment edits submit only changes, preserving date-only values and explicit clears', () => {
  const previous = { manufacturer: 'Maker', serial_number: 'A-12', expires_on: '2028-08-24' };
  assert.deepEqual(equipmentDetailsBody(previous, {
    ...previous, manufacturer: ' Maker ', expires_on: null, next_inspection_on: '2028-02-29',
  }, 'individual'), { expires_on: null, next_inspection_on: '2028-02-29' });
  assert.match(equipmentMaintenanceSummary(previous), /Expires 24 Aug 2028/);
  assert.equal(equipmentMaintenanceSummary(previous, 'en-US'), 'Expires Aug 24, 2028');
});

test('equipment validation rejects invalid days and individual serials on pooled equipment', () => {
  assert.throws(() => equipmentDetailsBody({}, { next_inspection_on: '2027-02-29' }, 'individual'), /valid date/);
  assert.throws(() => equipmentDetailsBody({}, { model_name: 'x'.repeat(121) }, 'individual'), /120 characters/);
  assert.throws(() => equipmentDetailsBody({}, { serial_number: 'A-12' }, 'pooled'), /serial number/);
  assert.deepEqual(equipmentDetailsBody({ serial_number: 'A-12' }, { serial_number: null }, 'pooled'), { serial_number: null });
});

test('an exact catalogue response must confirm requested dates and clears', () => {
  const request = { expires_on: null, next_inspection_on: '2028-02-29' };
  assert.ok(confirmsEquipmentDetails({ ...request, revision: 4 }, request));
  assert.ok(confirmsEquipmentDetails({}, { name: 'Legacy request' }));
  assert.equal(confirmsEquipmentDetails({ next_inspection_on: request.next_inspection_on }, request), false);
  assert.equal(confirmsEquipmentDetails({ ...request, expires_on: '2028-06-01' }, request), false);
});

test('equipment catalogue distinguishes identical items by their recorded campus and room', () => {
  const school_id = 'school';
  const space = (id: string, campus_id: string, name: string, parent_space_id: string | null): CampusSpace => ({
    id, school_id, campus_id, name, parent_space_id, code: id.toUpperCase(), kind: parent_space_id ? 'classroom' : 'building',
    capacity: null, is_accessible: false, is_bookable: false, status: 'active', revision: 1,
  });
  const catalogue = {
    campuses: [{ id: 'north', name: 'North Campus' }, { id: 'south', name: 'South Campus' }],
    spaces: [
      space('wing-n', 'north', 'East Wing', null), space('room-n', 'north', 'Room 101', 'wing-n'),
      space('wing-s', 'south', 'East Wing', null), space('room-s', 'south', 'Room 101', 'wing-s'),
    ],
  };
  const north: CampusResourceHolding = {
    id: 'n', school_id, campus_id: 'north', space_id: 'room-n', resource_type_id: 'safety',
    name: 'Fire extinguisher', quantity: 1, asset_tag: 'FE-1', state: 'available', notes: '', revision: 1,
    resource_type_name: 'Safety', category: 'safety', tracking_mode: 'individual', unit_label: 'items', serial_number: 'SF-1',
  };
  const south = { ...north, id: 's', campus_id: 'south', space_id: 'room-s', serial_number: 'SF-2' };
  const [match] = equipmentCatalogueRows(catalogue, [north, south], '  South  room 101 sf-2  ');
  assert.equal(match.item.id, 's');
  assert.match(match.detail, /^1 item · Safety · FE-1\nSouth Campus › East Wing › Room 101 \(ROOM-S\)$/);
  assert.equal(equipmentCatalogueRows(catalogue, [north], 'south').length, 0);
  const formatted = equipmentCatalogueRows({ ...catalogue, school: { operating_locale: 'en-GB' }, campuses: catalogue.campuses.map(campus => ({ ...campus, format_locale: campus.id === south.campus_id ? 'en-US' : null })) }, [{ ...south, expires_on: '2028-08-24' }], '');
  assert.equal(formatted[0].maintenance, 'Expires Aug 24, 2028');
  assert.match(equipmentCatalogueRows(catalogue, [{ ...north, space_id: 'room-s' }], '')[0].detail, /North Campus › Room unavailable$/);
  assert.match(equipmentCatalogueRows(catalogue, [{ ...north, space_id: null }], '')[0].detail, /North Campus › Campus inventory$/);
});

const piano: CampusResourceType = {
  id: 'piano', school_id: 'school', code: 'ART-KEYBOARD', name: 'Digital Piano', category: 'other',
  tracking_mode: 'individual', unit_label: 'units', is_active: true, revision: 1,
};

test('resource type search includes types without equipment and intersects a receipt with the current catalogue', () => {
  const stand: CampusResourceType = {
    ...piano, id: 'stand', name: 'Music Stand', code: 'ART-MUSIC-STAND', tracking_mode: 'pooled', is_active: false,
  };
  const kit: CampusResourceType = {
    ...piano, id: 'kit', name: 'Optics kit', code: 'OPT-1', category: 'lab_equipment', unit_label: 'sets',
  };
  const types = [piano, stand, kit];
  assert.deepEqual(resourceTypeRows(types, '  '), types);
  assert.deepEqual(resourceTypeRows(types, '  art-KEYboard   piano individual '), [piano]);
  assert.deepEqual(resourceTypeRows(types, 'equipment OPT-1 sets lab'), [kit]);
  assert.deepEqual(resourceTypeRows(types, 'art pooled'), [stand]);
  const imported = new Set(['stand', 'piano', 'no-longer-visible']);
  assert.deepEqual(resourceTypeRows(types, '', imported), [piano, stand]);
  assert.deepEqual(resourceTypeRows(types, 'Music', imported), [stand]);
  assert.deepEqual(resourceTypeRows(types, 'OPT-1', imported), []);
  assert.deepEqual(resourceTypeRows(types, '', new Set()), []);
});

test('equipment search resolves type codes by ID within the supplied inventory', () => {
  const catalogue = {
    campuses: [{ id: 'north', name: 'North Campus' }], spaces: [],
    resource_types: [piano, { ...piano, id: 'different', code: 'DIGITAL-KEYS' }],
  };
  const first: CampusResourceHolding = {
    id: 'first', school_id: 'school', campus_id: 'north', space_id: null, resource_type_id: piano.id,
    name: 'Stage instrument', quantity: 1, asset_tag: 'KEY-01', state: 'available', notes: '', revision: 1,
    resource_type_name: piano.name, category: 'other', tracking_mode: 'individual', unit_label: 'units',
  };
  const second = { ...first, id: 'second', resource_type_id: 'different', asset_tag: 'KEY-02' };
  const rows = equipmentCatalogueRows(catalogue, [first, second], ' art-keyboard North STAGE  ');
  assert.deepEqual(rows.map(row => row.item.id), ['first']);
  assert.equal(rows[0].location, 'North Campus › Campus inventory');
  assert.deepEqual(equipmentCatalogueRows(catalogue, [second], 'ART-KEYBOARD'), []);
  assert.deepEqual(equipmentCatalogueRows(catalogue, [first, second], 'digital-keys key-01'), []);
  assert.deepEqual(equipmentCatalogueRows(catalogue, [], 'ART-KEYBOARD'), []);
});

test('the shared icon codes match the writer and resolve to themed app icons', () => {
  const writer = readFileSync(new URL('../../backend/src/institution-setup/resource-type.contracts.ts', import.meta.url), 'utf8');
  const block = writer.match(/export const resourceIconCodes = \[([\s\S]*?)\] as const;/)?.[1] ?? '';
  assert.deepEqual([...block.matchAll(/'([^']+)'/g)].map(match => match[1]), [...resourceIconCodes]);
  for (const code of resourceIconCodes) assert.ok(productIconDefinitions[equipmentIcon('safety', 'Pump', code)]);
  assert.equal(equipmentIcon('computer', 'Computer'), 'resource-computer');
  assert.equal(equipmentIcon('other', 'Digital Piano'), 'resource-music');
  assert.equal(equipmentIcon('safety', 'Existing cabinet', 'audio'), 'resource-audio');
  assert.equal(equipmentIcon(undefined, 'Pipe leak', null, 'tools'), 'resource-water');
  assert.equal(equipmentIcon(undefined, 'Door stuck', null, 'tools'), 'resource-door');
});
