import assert from 'node:assert/strict';
import test from 'node:test';
import { staffLeaveSetup } from '../src/lib/staff-leave-presentation';

test('missing policy and unconfirmed route are presented together without changing either gate', () => {
  const view = staffLeaveSetup('No confirmed decision route is effective for staff leave.', false);
  assert.equal(view.warning, null);
  assert.match(view.emptyMessage, /leave policy/);
  assert.match(view.emptyMessage, /reviews requests/);
});

test('a missing reviewer remains visible when a policy is available', () => {
  const view = staffLeaveSetup('No confirmed decision route is effective for staff leave.', true);
  assert.match(view.warning!, /reviewer.*confirmed/);
});

test('other server reasons remain visible, including temporary or ambiguous conditions', () => {
  const reason = 'More than one decision route is effective for staff leave.';
  assert.equal(staffLeaveSetup(reason, false).warning, reason);
  assert.equal(staffLeaveSetup(reason, true).warning, reason);
});
