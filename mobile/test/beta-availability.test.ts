import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceManifest } from '../../packages/contracts/src/workspace';
import { betaDestinationVisible, betaGoalVisible, betaWorkspace } from '../src/lib/beta-availability';

test('beta preserves authorized operational fees and review Work while keeping parked tools hidden', () => {
  const area = (key: string) => ({ key, href: '/areas/' + key, surfaces: [] });
  const feeAccount = { key: 'fees', href: '/areas/fees', surfaces: [{ key: 'account:person:exact', href: '/areas/fees/account?scope=person&person_id=exact' }] };
  const repair = { id: 'repair', href: '/areas/facilities?repair=exact', direction: 'needs_me', urgency: 'normal' };
  const fee = { id: 'fee', href: '/work/fee-reviews/exact', direction: 'needs_me', urgency: 'due_soon' };
  const verification = { key: 'verification', href: '/more/verification' };
  const manifest = {
    areas: [feeAccount, area('facilities'), area('calendar'), area('insights')],
    more: { setup: [verification], groups: [{ items: [verification] }] },
    today: { now: [], next: [{ href: '/areas/calendar?date=2026-12-13' }], attention: { total: 2, overdue: 0, due_soon: 1 } },
    work: { items: [repair, fee], total: 2, counts: { needs_me: 2, waiting: 0 } },
  } as unknown as WorkspaceManifest;
  const visible = betaWorkspace(manifest);
  assert.deepEqual(visible.areas.map(item => item.key), ['fees', 'facilities', 'calendar', 'insights']);
  assert.deepEqual(visible.more.setup, []);
  assert.deepEqual(visible.more.groups, []);
  assert.deepEqual(visible.work.items, [repair, fee]);
  assert.deepEqual(visible.areas[0]?.surfaces, feeAccount.surfaces);
  assert.deepEqual(visible.work.counts, { needs_me: 2, waiting: 0 });
  assert.deepEqual(visible.today.next, manifest.today.next);
  assert.deepEqual(visible.today.attention, { total: 2, overdue: 0, due_soon: 1 });
  assert.equal(manifest.areas.length, 4);
  assert.equal(betaDestinationVisible('/areas/fees/account?scope=person&person_id=exact'), true);
  assert.equal(betaDestinationVisible('/areas/fees/ledger'), true);
  assert.equal(betaDestinationVisible('/work/fee-reviews/exact'), true);
  assert.equal(betaDestinationVisible('/areas/insights/finance?period=current'), false);
  assert.equal(betaDestinationVisible('/more/account/assistant'), false);
  assert.equal(betaDestinationVisible('/more/app-feedback'), true);
  assert.equal(betaDestinationVisible('/more/policies?policy=published'), true);
  assert.equal(betaGoalVisible('fees', '/more/setup/capabilities?task=fees'), false);
  assert.equal(betaGoalVisible('facilities', '/more/setup/capabilities?task=facilities'), true);
});
