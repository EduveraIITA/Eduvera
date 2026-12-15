import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstitutionSetup } from '../../packages/contracts/src/institution';
import { readSetupCsv, setupCsvAccepted, setupCsvPath, setupCsvPlaceLabeler, setupCsvRefreshPath, setupCsvTemplate } from '../src/lib/setup-csv';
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
  ] as const) {
    const template = setupCsvTemplate(kind);
    assert.equal(template.name, `campus-${kind}-template.csv`);
    assert.throws(() => readSetupCsv(kind, template.text), /Import between 1 and 100 rows/);
    assert.equal(readSetupCsv(kind, template.text + rows).rows.length, 1);
  }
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
