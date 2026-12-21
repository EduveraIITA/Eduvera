import assert from 'node:assert/strict';
import test from 'node:test';
import { campusEventTargets, campusEventMatchesQuery, campusLiveRelay, campusSnapshotCovers, gateInvalidatedPassId } from '../src/lib/campus-event-invalidation';
import type { CampusEventFrame } from '../src/lib/campus-event-stream';

const scope = 'account-campus-live', school = 'school-a', namespace = 'live:school-a';
function event(refresh: unknown[], eventType = 'facilities.updated'): CampusEventFrame {
  return { event: eventType, cursor: 'v2-10', data: { id: 'event1', type: eventType, school_id: school, namespace_id: namespace, payload: { refresh } } };
}

test('events resolve semantic hints within exact institution and namespace only', () => {
  assert.deepEqual(campusEventTargets(event(['facilities', 'workspace', 'attention']), school, namespace), ['facilities', 'workspace', 'attention', 'notifications']);
  assert.equal(campusEventTargets(event(['facilities']), 'school-b', namespace), null);
  assert.equal(campusEventTargets(event(['facilities']), school, 'scenario:one:run:two'), null);
  const malformed = event(['facilities']);
  assert.equal(campusEventTargets({ ...malformed, event: 'governance.updated' }, school, namespace), null);
  assert.equal(campusEventTargets({ ...malformed, cursor: undefined }, school, namespace), null);
  assert.deepEqual(campusEventTargets(event(['constructor', '__proto__', '/api/v1/workspace'], 'unknown.updated'), school, namespace), []);
});

test('event refresh matches only affected cache family and current scope', () => {
  const targets = new Set(campusEventTargets(event(['facilities', 'workspace']), school, namespace)!);
  for (const key of [
    ['campus', scope, '/api/v1/schools/school-a/facilities/repairs/repair-a'],
    ['campus', scope, '/api/v1/workspace', 'navigation'],
    ['campus', scope, '/api/v1/workspace', '?campus_id=branch'],
  ]) assert.equal(campusEventMatchesQuery(key, scope, school, targets), true);
  for (const key of [
    ['campus', scope, '/api/v1/schools/school-a/resources'],
    ['campus', scope, '/api/v1/schools/school-b/facilities/repairs'],
    ['campus', 'other-account', '/api/v1/workspace'],
    ['campus', scope, '/api/v1/schools/school-a/facilities-other'],
    ['campus', scope, '/api/v1/notifications/?limit=1'],
  ]) assert.equal(campusEventMatchesQuery(key, scope, school, targets), false);
});

test('informational calendar, notification, assessment and assigned work events target the appropriate view', () => {
  for (const [hints, path] of [
    [['calendar'], '/api/v1/schools/school-a/campus-dates?from=2026-12-21'],
    [['campus-scenes'], '/api/v1/schools/school-a/campus-scenes/'],
    [['learning-assignments'], '/api/v1/learning/assignments/'],
    [['assessments'], '/api/v1/schools/school-a/assessments/'],
    [['staff-operations'], '/api/v1/schools/school-a/staff/profiles'],
    [['notifications'], 'notifications'],
    [['notifications'], '/api/v1/notifications/?limit=1'],
  ] as const) {
    const targets = new Set(campusEventTargets(event([...hints]), school, namespace)!);
    assert.ok(campusEventMatchesQuery(['campus', scope, path], scope, school, targets));
  }
});


test('browser relay carries only bounded semantic changes and accepts no forged path', () => {
  assert.deepEqual(campusLiveRelay({ kind: 'changes', targets: ['workspace', 'workspace', 'facilities'] }), { kind: 'changes', targets: ['workspace', 'facilities'] });
  assert.equal(campusLiveRelay({ kind: 'changes', targets: ['https://outside.example'] }), null);
  assert.deepEqual(campusLiveRelay({ kind: 'sync', payload: { secret: 'ignored' } }), { kind: 'sync' });
});

test('known legacy source event without a refresh hint still reaches its owning view', () => {
  assert.deepEqual(campusEventTargets(event([], 'campus_dates.corrected'), school, namespace), ['calendar', 'campus-dates', 'workspace']);
  assert.deepEqual(campusEventTargets(event([], 'attendance.register.locked'), school, namespace), ['attendance', 'attendance-registers', 'activities/registers', 'workspace']);
});


test('complete snapshot covers only committed positions in the same cursor namespace', () => {
  assert.equal(campusSnapshotCovers({ read_cursor: 'v2-10' }, 'v2-10'), true);
  assert.equal(campusSnapshotCovers({ read_cursor: 'v2-9' }, 'v2-10'), false);
  assert.equal(campusSnapshotCovers({ read_cursor: 'v2-100' }, 'v2-10'), true);
  assert.equal(campusSnapshotCovers({ read_cursor: 'v3-1234567890abcdef-100' }, 'v3-abcdefghij123456-10'), false);
  assert.equal(campusSnapshotCovers({ read_cursor: 'v2-9999999999999999999' }, 'v2-10'), false);
  assert.equal(campusSnapshotCovers({}, 'v2-10'), false);
});

test('same-session peers accept only a boolean delivery-health proof', () => {
  assert.deepEqual(campusLiveRelay({ kind: 'health', healthy: true }), { kind: 'health', healthy: true });
  assert.deepEqual(campusLiveRelay({ kind: 'health', healthy: false }), { kind: 'health', healthy: false });
  assert.equal(campusLiveRelay({ kind: 'health', healthy: 'healthy' }), null);
});

test('composite calendar sources refresh only their own campus and category', () => {
  const key = (category: string, schoolId = school) => ['campus',scope,'important-calendar','actor',schoolId,'surface','','','Asia/Kolkata','2026-12-01','2026-12-31',category];
  const targets = new Set(campusEventTargets(event(['calendar'],'campus_dates.published'),school,namespace)!);
  assert.equal(campusEventMatchesQuery(key('milestones'),scope,school,targets),true);
  assert.equal(campusEventMatchesQuery(key('assessments'),scope,school,targets),false);
  assert.equal(campusEventMatchesQuery(key('milestones','another-school'),scope,school,targets),false);
  const assessments = new Set(campusEventTargets(event(['assessments'],'assessment.updated'),school,namespace)!);
  assert.equal(campusEventMatchesQuery(key('assessments'),scope,school,assessments),true);
  assert.equal(campusEventMatchesQuery(key('milestones'),scope,school,assessments),false);
});


test('private pass invalidation relays only an exact neutral generation identifier',()=>{
  const passId='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const frame=event(['gate'],'gate.pass.invalidated');
  frame.data={...frame.data as object,payload:{pass_id:passId,qr:'private credential'}};
  assert.equal(gateInvalidatedPassId(frame),passId);
  assert.equal(gateInvalidatedPassId({...frame,event:'gate.updated'}),undefined);
  assert.equal(gateInvalidatedPassId({...frame,data:{payload:{pass_id:'eduera-gate:token'}}}),undefined);
  assert.deepEqual(campusLiveRelay({kind:'gate-pass-invalidated',passId,qr:'private credential'}),{kind:'gate-pass-invalidated',passId});
  assert.equal(campusLiveRelay({kind:'gate-pass-invalidated',passId:'not-a-generation'}),null);
});
