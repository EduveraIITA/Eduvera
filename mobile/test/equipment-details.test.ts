import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusResourceHolding, CampusSpace } from '../../packages/contracts/src/institution';
import { confirmsEquipmentDetails, equipmentCatalogueRows, equipmentDetailsBody, equipmentMaintenanceSummary } from '../src/lib/equipment-details';

test('equipment edits submit only changes, preserving date-only values and explicit clears', () => {
  const previous = { manufacturer: 'Maker', serial_number: 'A-12', expires_on: '2028-08-24' };
  assert.deepEqual(equipmentDetailsBody(previous, {
    ...previous, manufacturer: ' Maker ', expires_on: null, next_inspection_on: '2028-02-29',
  }, 'individual'), { expires_on: null, next_inspection_on: '2028-02-29' });
  assert.match(equipmentMaintenanceSummary(previous), /Expires 24 Aug 2028/);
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
  assert.match(equipmentCatalogueRows(catalogue, [{ ...north, space_id: 'room-s' }], '')[0].detail, /North Campus › Room unavailable$/);
  assert.match(equipmentCatalogueRows(catalogue, [{ ...north, space_id: null }], '')[0].detail, /North Campus › Campus inventory$/);
});
