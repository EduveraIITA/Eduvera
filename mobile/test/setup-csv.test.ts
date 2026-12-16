import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstitutionSetup } from '../../packages/contracts/src/institution';
import { readSetupCsv, reviewSetupCsv, setupCsvAccepted, setupCsvPath, setupCsvPlaceLabeler, setupCsvReceipt, setupCsvRefreshPath, setupCsvTemplate } from '../src/lib/setup-csv';
import { validateNativePendingAction, type NativePendingAction, type NativePendingScope } from '../src/lib/native-pending-action';

const school = '10000000-0000-4000-8000-000000000001', campus = '10000000-0000-4000-8000-000000000002';
const key = '10000000-0000-4000-8000-000000000003', child = '10000000-0000-4000-8000-000000000004', parent = '10000000-0000-4000-8000-000000000005';
const scope: NativePendingScope = { actorId: 'actor', schoolId: school, mode: 'live', namespaceId: null, origin: 'https://campus.example' };
const csv = '\uFEFFname,code,kind,parent_code,capacity\r\n"Room ""A"", East",a,seminar_hall,first,24\r\nFirst floor,first,floor,,\r\n';

test('setup CSV accepts ordinary spreadsheet quoting and exact typed columns', () => {
  const parsed = readSetupCsv('spaces', csv);
  assert.deepEqual(parsed.rows[0], { name: 'Room "A", East', code: 'A', kind: 'seminar_hall', parent_code: 'FIRST', capacity: 24 });
  assert.throws(() => readSetupCsv('equipment', csv));
  assert.throws(() => readSetupCsv('spaces', csv.replace('first,24', 'first,2.5')));
  assert.throws(() => readSetupCsv('spaces', csv.replace('Room ""A"", East"', 'Room ""A"", East')));
});

test('setup import binds acknowledgement to the selected campus and exact submitted hierarchy', () => {
  const input = readSetupCsv('spaces', csv);
  const action: NativePendingAction = {
    version: 1, domain: 'resources', scope, clientId: key, ownerHref: '/more/setup/institution/campus?csv=spaces',
    endpoint: setupCsvPath(school), refreshPath: setupCsvPath(school).replace('imports/', ''),
    method: 'POST', phase: 'unknown', replayPolicy: 'same_request', fencedSetupWrite: true,
    source: { kind: 'setup_csv_import', sourceId: campus, revision: 0 }, createdAt: '2026-12-13T10:00:00Z',
    payload: { kind: 'json', body: JSON.stringify({ ...input, command_id: key, campus_id: campus }) },
  };
  const receipt = { command_id: key, school_id: school, campus_id: campus, kind: 'spaces',
    rows: [{ ...input.rows[0], id: child, parent_space_id: parent }, { ...input.rows[1], id: parent, parent_space_id: null }] };
  assert.ok(validateNativePendingAction(action, scope, 'resources'));
  const accepted = { ...action, phase: 'accepted' as const, refreshPath: setupCsvRefreshPath(receipt, action) };
  assert.ok(validateNativePendingAction(accepted, scope, 'resources'));
  assert.equal(validateNativePendingAction({ ...accepted, refreshPath: accepted.refreshPath.replace(key, child) }, scope, 'resources'), false);
  assert.deepEqual(setupCsvAccepted(receipt, accepted), { count: 2, kind: 'spaces', campusId: campus });
  assert.throws(() => setupCsvAccepted({ ...receipt, campus_id: child }, accepted));
  assert.throws(() => setupCsvAccepted({ ...receipt, rows: [{ ...receipt.rows[0], parent_space_id: child }, receipt.rows[1]] }, accepted));
});

test('download templates use the exact accepted columns with no sample records', () => {
  for (const [kind, rows] of [
    ['spaces', 'Science Block,BLOCK,building,,'],
    ['equipment', 'Projector,PROJECTOR,ROOM,1,AV-01'],
    ['resource_types', 'Tripod,TRIPOD,other,individual,items,true'],
  ] as const) {
    const template = setupCsvTemplate(kind);
    assert.equal(template.name, `campus-${kind.replace('_', '-')}-template.csv`);
    assert.throws(() => readSetupCsv(kind, template.text), /Import between 1 and 100 rows/);
    assert.equal(readSetupCsv(kind, template.text + rows).rows.length, 1);
  }
});

test('resource type CSV uses catalogue validation and supports reviewed defaults without a campus', () => {
  const header = setupCsvTemplate('resource_types').text;
  const input = readSetupCsv('resource_types', header + '"Tripod, large",tripod,,,,\r\nLaptop,laptop,computer,pooled,devices,FALSE');
  assert.deepEqual(input.rows, [
    { name: 'Tripod, large', code: 'TRIPOD', category: 'other', tracking_mode: 'individual', unit_label: 'items', is_active: true },
    { name: 'Laptop', code: 'LAPTOP', category: 'computer', tracking_mode: 'pooled', unit_label: 'devices', is_active: false },
  ]);
  const catalogue = { campuses: [], resource_types: [] } as unknown as InstitutionSetup;
  assert.doesNotThrow(() => reviewSetupCsv(input, catalogue));
  assert.throws(() => reviewSetupCsv(input, { ...catalogue, resource_types: [{ code: 'LAPTOP', is_active: false }] as InstitutionSetup['resource_types'] }), /LAPTOP is already in use/);
  assert.throws(() => readSetupCsv('resource_types', header + 'Tripod,TRIPOD,other,individual,items,yes'), /Row 2:.*true or false/);
  assert.throws(() => readSetupCsv('resource_types', header + 'Tripod,TRIPOD,invalid,individual,items,true'), /Row 2:/);
  assert.throws(() => readSetupCsv('resource_types', header + `${'X'.repeat(121)},CODE,,,,`), /Row 2:/);
  assert.throws(() => readSetupCsv('resource_types', header + 'Tripod,TRIPOD,,,,\r\n'.repeat(101)), /100 data rows/);
  const duplicate = readSetupCsv('resource_types', header + 'Tripod,TRIPOD,,,,\r\nTripod copy,tripod,,,,');
  assert.throws(() => reviewSetupCsv(duplicate, catalogue), /TRIPOD is already in use/);
});

test('resource type CSV recovery validates institution scope and the exact receipt', () => {
  const input = readSetupCsv('resource_types', setupCsvTemplate('resource_types').text + 'Tripod,TRIPOD,,,,');
  const payload = { ...input, command_id: key };
  const action: NativePendingAction = {
    version: 1, domain: 'resources', scope, clientId: key, ownerHref: '/areas/resources?view=setup',
    endpoint: setupCsvPath(school), refreshPath: setupCsvPath(school).replace('imports/', ''),
    method: 'POST', phase: 'unknown', replayPolicy: 'same_request', fencedSetupWrite: true,
    source: { kind: 'setup_csv_import', sourceId: school, revision: 0 }, createdAt: '2026-12-13T10:00:00Z',
    payload: { kind: 'json', body: JSON.stringify(payload) },
  };
  assert.ok(validateNativePendingAction(action, scope, 'resources'));
  const withCampus = { ...action, payload: { kind: 'json' as const, body: JSON.stringify({ ...payload, campus_id: campus }) } };
  assert.equal(validateNativePendingAction(withCampus, scope, 'resources'), false);
  assert.equal(validateNativePendingAction({ ...action, source: { ...action.source!, sourceId: campus } }, scope, 'resources'), false);
  const invalidRow = { ...action, payload: { kind: 'json' as const, body: JSON.stringify({ ...payload, rows: [{ ...input.rows[0], is_active: 'true' }] }) } };
  assert.equal(validateNativePendingAction(invalidRow, scope, 'resources'), false);
  const receipt = { command_id: key, school_id: school, kind: 'resource_types', rows: [{ ...input.rows[0], id: child }] };
  const accepted = { ...action, phase: 'accepted' as const, refreshPath: setupCsvRefreshPath(receipt, action) };
  assert.ok(validateNativePendingAction(accepted, scope, 'resources'));
  assert.deepEqual(setupCsvAccepted(receipt, accepted), { count: 1, kind: 'resource_types', campusId: null });
  assert.throws(() => setupCsvAccepted({ ...receipt, campus_id: null }, accepted));
  assert.throws(() => setupCsvAccepted({ ...receipt, school_id: campus }, accepted));
  assert.throws(() => setupCsvAccepted({ ...receipt, rows: [{ ...receipt.rows[0], unit_label: 'different' }] }, accepted));
});

test('CSV review qualifies a proposed floor against its saved building in the selected campus', () => {
  const parsed = readSetupCsv('spaces', csv.replace('first,floor,,', 'first,floor,BLOCK,'));
  const spaces = [
    { id: parent, code: 'BLOCK', name: 'North Block', campus_id: campus, parent_space_id: null },
    { id: child, code: 'BLOCK', name: 'South Block', campus_id: school, parent_space_id: null },
  ] as InstitutionSetup['spaces'];
  const label = setupCsvPlaceLabeler(parsed, { spaces }, campus);
  assert.equal(label('FIRST'), 'North Block › First floor (FIRST)');
});

test('only exact resource type import receipts expose unique IDs for showing the new batch', () => {
  const input = readSetupCsv('resource_types', setupCsvTemplate('resource_types').text +
    'Digital Piano,ART-KEYBOARD,other,individual,units,true\r\nMusic Stand,ART-MUSIC-STAND,other,pooled,units,true');
  const action: NativePendingAction = {
    version: 1, domain: 'resources', scope, clientId: key, ownerHref: '/more/setup/institution/campus?section=equipment',
    endpoint: setupCsvPath(school), refreshPath: setupCsvPath(school).replace('imports/', ''),
    method: 'POST', phase: 'unknown', replayPolicy: 'same_request', fencedSetupWrite: true,
    source: { kind: 'setup_csv_import', sourceId: school, revision: 0 }, createdAt: '2026-12-13T10:00:00Z',
    payload: { kind: 'json', body: JSON.stringify({ ...input, command_id: key }) },
  };
  const first = { ...input.rows[0], id: child }, second = { ...input.rows[1], id: parent };
  const receipt = { command_id: key, school_id: school, kind: 'resource_types', rows: [first, second] };
  const expected = { kind: 'resource_types', campusId: null, count: 2, ids: new Set([child, parent]) };
  assert.deepEqual(setupCsvReceipt(receipt, action), expected);
  const recovered = { ...action, phase: 'accepted' as const, refreshPath: setupCsvRefreshPath(receipt, action) };
  assert.deepEqual(setupCsvReceipt(receipt, recovered), expected);
  assert.deepEqual(setupCsvAccepted(receipt, recovered), { kind: 'resource_types', campusId: null, count: 2 });
  for (const invalid of [
    { ...receipt, command_id: parent }, { ...receipt, school_id: campus }, { ...receipt, campus_id: campus },
    { ...receipt, rows: [first, { ...second, id: child }] }, { ...receipt, rows: [first, { ...second, id: '' }] },
    { ...receipt, rows: [second, first] }, { ...receipt, rows: [first] },
    { ...receipt, rows: [first, { ...second, tracking_mode: 'individual' }] },
  ]) {
    assert.throws(() => setupCsvReceipt(invalid, recovered));
    assert.throws(() => setupCsvRefreshPath(invalid, action));
  }
});
