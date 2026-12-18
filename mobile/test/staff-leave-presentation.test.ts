import assert from 'node:assert/strict';
import test from 'node:test';
import { coverOfferState, staffLeaveSetup, staffLeavePolicyChoice } from '../src/lib/staff-leave-presentation';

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


test('expired and overdue offers expose manual review without another recipient response', () => {
  const current = { status: 'offered' as const, offer_route_status: 'offered' as const,
    offer_response_due_at: '2026-12-18T06:30:00Z', time_zone: 'Asia/Kathmandu' };
  const open = coverOfferState(current);
  assert.equal(open.canRespond, true);
  assert.equal(open.canOffer, false);
  assert.match(open.deadline!, /12:15/);
  const overdue = coverOfferState({ ...current, offer_response_overdue: true });
  assert.equal(overdue.canRespond, false);
  assert.equal(overdue.canOffer, true);
  assert.equal(overdue.overdue, true);
  const expired = coverOfferState({ ...current, status: 'open', offer_route_status: 'expired' });
  assert.equal(expired.expired, true);
  assert.equal(expired.canRespond, false);
  assert.equal(expired.canOffer, true);
  const withdrawn = coverOfferState({ ...current, status: 'open', offer_route_status: 'cancelled' });
  assert.equal(withdrawn.withdrawn, true);
  assert.equal(withdrawn.canRespond, false);
  assert.equal(withdrawn.canOffer, true);
  const legacy = coverOfferState({ status: 'offered' });
  assert.equal(legacy.canRespond, true);
  assert.equal(legacy.deadline, null);
  assert.equal(coverOfferState({ ...current, status: 'accepted', offer_response_overdue: true }).canOffer, false);
});

test('leave policies spanning independent years require the exact selection', () => {
  const balances = [{policy_id:'first',academic_year:'2026-27'},{policy_id:'second',academic_year:'2027'}];
  assert.equal(staffLeavePolicyChoice(balances,''),'');
  assert.equal(staffLeavePolicyChoice(balances,'second'),'second');
  assert.equal(staffLeavePolicyChoice(balances,'removed'),'');
  assert.equal(staffLeavePolicyChoice(balances.slice(0,1),''),'first');
});
