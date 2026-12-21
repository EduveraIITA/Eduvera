import assert from 'node:assert/strict';
import test from 'node:test';
import { decorateAttentionNavigation, notificationTargetHref, notificationTrail, targetUnderRoute, targetsOnScreen, trailCount } from '../src/lib/notification-trail';
import { campusEventTargets } from '../src/lib/campus-event-invalidation';

const school = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const child = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const href = `/areas/attendance/records?student_id=${child}&record_id=${id}&revision=2`;
const valid = { id, title: 'Attendance changed', link: href, count: 2, attention_eligible: true };

test('unread trail follows only the selected campus, exact path branches and learner', () => {
  const response = { unread_count: 9, unread_trail: { school_id: school, targets: [valid, { ...valid, id: other, link: '/areas/attendance-old/records', count: 1 }, { ...valid, link: '//example.com/areas' }] } };
  const targets = notificationTrail(response, school);
  assert.equal(targets.length, 2);
  assert.equal(trailCount(targets, ['/areas']), 3);
  assert.equal(trailCount(targets, ['/areas/attendance', '/areas/attendance/records']), 2);
  assert.equal(trailCount(targets, [`/areas/attendance/records?student_id=${other}`]), 0);
  assert.equal(targetUnderRoute(targets[0]!, `/areas/attendance/records?student_id=${child}`), true);
  assert.deepEqual(notificationTrail(response, other), []);
});

test('only an exact source route receives the existing owner acknowledgement ID', () => {
  const targets = notificationTrail({ unread_count: 2, unread_trail: { school_id: school, targets: [valid] } }, school);
  const opened = notificationTargetHref(targets[0]!);
  assert.equal(opened, href + `&attention_notification_id=${id}`);
  assert.equal(decorateAttentionNavigation(href, targets), opened);
  assert.equal(decorateAttentionNavigation('/areas/attendance/records', targets), '/areas/attendance/records');
  assert.equal(decorateAttentionNavigation(href.replace('revision=2', 'revision=1'), targets), href.replace('revision=2', 'revision=1'));
  assert.equal(decorateAttentionNavigation(opened, targets), opened);
  assert.equal(decorateAttentionNavigation(href, [{ ...targets[0]!, attentionEligible: false }]), href);
});

test('notification-producing events invalidate the bell even when their domain does not declare a notification refresh', () => {
  const namespace = `live:${school}`;
  const frame = { event: 'resources.updated', cursor: 'v2-5', data: { id, type: 'resources.updated', school_id: school, namespace_id: namespace, payload: {}, notification_changed: true } };
  const targets = campusEventTargets(frame, school, namespace)!;
  assert.ok(targets.includes('notifications'));
  assert.ok(targets.includes('resources'));
  assert.equal(campusEventTargets(frame, other, namespace), null);
});

test('filtered lists still expose their new records and directories expose orphan destinations', () => {
  const targets = notificationTrail({ unread_count: 2, unread_trail: { school_id: school, targets: [valid] } }, school);
  assert.equal(targetsOnScreen(targets, '/areas/attendance/records?page=3&search=someone').length, 1);
  assert.equal(targetsOnScreen(targets, '/areas', ['/areas/attendance']).length, 0);
  assert.equal(targetsOnScreen(targets, '/areas', ['/areas/resources']).length, 1);
});
