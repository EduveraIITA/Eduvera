import test from 'node:test';
import assert from 'node:assert/strict';
import { readStaffCsv, staffCsvCommands, staffCsvReview } from '../src/lib/staff-csv';
import { definitiveNativeRefusal, validateNativePendingAction, type NativePendingAction } from '../src/lib/native-pending-action';

const header = 'first_name,last_name,staff_code,designation,staff_kind,employment_type';
const source = `${header}\r\nAsha,Example,A-100,"Evening, library",non_teaching,\r\n\r\nRohan,Example,R-200,Teacher,teaching,full_time`;

test('staff CSV keeps spreadsheet quoting and source row identity with explicit limits', () => {
  const rows = readStaffCsv('\uFEFF' + source);
  assert.deepEqual(rows.map(row => [row.row_number, row.designation, row.employment_type]), [
    [2, 'Evening, library', 'unspecified'], [4, 'Teacher', 'full_time'],
  ]);
  assert.throws(() => readStaffCsv(source + '\nRohan,Example,a-100,Teacher,teaching,full_time'), /Row 5.*repeated/);
  assert.throws(() => readStaffCsv(source + '\nRohan,Example,R-300,"Teacher,teaching,full_time'), /quoted cell/);
  assert.throws(() => readStaffCsv(source.replace('designation,', 'email,')), /column names/);
  assert.throws(() => readStaffCsv(header + '\n' + Array.from({ length: 41 }, (_, index) => `Rohan,Example,R-${index},Teacher,teaching,`).join('\n')), /40 staff rows/);
});

test('name matches and repeated names need an explicit identity and retain the reviewed person revision', () => {
  const rows = readStaffCsv(source);
  const person = { id: 'existing-person', label: 'Asha Example', revision: 9, affiliations: ['worker'] };
  const checks = rows.map((row, index) => ({
    row_id: String(row.row_number), name: row.name, normalized_name: row.name.toLowerCase(),
    matches: index ? [] : [person], total: index ? 0 : 1, truncated: false,
  }));
  const review = staffCsvReview(rows, checks, []);
  assert.equal(review[0]?.decision, '');
  assert.equal(review[1]?.decision, 'create');
  assert.throws(() => staffCsvCommands(review), /row 2/);
  const commands = staffCsvCommands([{ ...review[0]!, decision: 'person:existing-person' }, { ...review[1]!, decision: 'skip' }]);
  assert.deepEqual(commands[0]?.profile, {
    person: { id: person.id, expected_revision: 9 }, staff_code: 'A-100', designation: 'Evening, library',
    staff_kind: 'non_teaching', employment_type: 'unspecified', joined_on: null,
  });
  assert.throws(() => staffCsvReview(rows, checks, ['r-200']), /already in use/);
});

test('the secure staff import journal binds its request, receipt and recovered rollback to the same command', () => {
  const clientId = '11111111-1111-4111-8111-111111111111', schoolId = '22222222-2222-4222-8222-222222222222';
  const scope = { actorId: clientId, schoolId, mode: 'live' as const, namespaceId: null, origin: 'https://thatcampus.invalid' };
  const endpoint = `/api/v1/schools/${schoolId}/staff/profiles/intake-batches/`;
  const action: NativePendingAction = {
    version: 1, domain: 'people', scope, clientId, ownerHref: '/more/setup/responsibilities?section=import',
    endpoint, refreshPath: endpoint + clientId + '/', method: 'POST', phase: 'accepted', replayPolicy: 'same_request',
    createdAt: '2026-12-14T10:00:00Z', payload: { kind: 'json', body: JSON.stringify({ idempotency_key: clientId }) },
  };
  assert.equal(validateNativePendingAction(action, scope, 'people'), true);
  assert.equal(validateNativePendingAction({ ...action, refreshPath: endpoint + schoolId + '/' }, scope, 'people'), false);
  const error = { status: 422, details: { error: { code: 'staff_batch_rolled_back', fields: { command_id: clientId } } } };
  assert.equal(definitiveNativeRefusal(error, true, { ...action, phase: 'unknown' }), true);
  assert.equal(definitiveNativeRefusal(error, true, { ...action, clientId: schoolId, phase: 'unknown' }), false);
});
