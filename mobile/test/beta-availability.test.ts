import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceManifest } from '../../packages/contracts/src/workspace';
import { betaDestinationVisible, betaGoalVisible, betaWorkspace } from '../src/lib/beta-availability';

test('beta hides parked areas, setup items, and fee attention while preserving authorized operating tools', () => {
  const area = (key: string) => ({ key, href: '/areas/' + key, surfaces: [] });
  const repair = { id: 'repair', href: '/areas/facilities?repair=exact', direction: 'needs_me', urgency: 'normal' };
  const fee = { id: 'fee', href: '/work/fee-reviews/exact', direction: 'needs_me', urgency: 'due_soon' };
  const verification = { key: 'verification', href: '/more/verification' };
  const manifest = {
    areas: [area('fees'), area('facilities'), area('calendar'), area('insights')],
    more: { setup: [verification], groups: [{ items: [verification] }] },
    today: { now: [], next: [{ href: '/areas/calendar?date=2026-12-13' }], attention: { total: 2, overdue: 0, due_soon: 1 } },
    work: { items: [repair, fee], total: 2, counts: { needs_me: 2, waiting: 0 } },
  } as unknown as WorkspaceManifest;
  const visible = betaWorkspace(manifest);
  assert.deepEqual(visible.areas.map(item => item.key), ['facilities', 'calendar', 'insights']);
  assert.deepEqual(visible.more.setup, []);
  assert.deepEqual(visible.more.groups, []);
  assert.deepEqual(visible.work.items, [repair]);
  assert.deepEqual(visible.today.next, manifest.today.next);
  assert.deepEqual(visible.today.attention, { total: 1, overdue: 0, due_soon: 0 });
  assert.equal(manifest.areas.length, 4);
  assert.equal(betaDestinationVisible('/areas/insights/finance?period=current'), false);
  assert.equal(betaDestinationVisible('/more/account/assistant'), false);
  assert.equal(betaDestinationVisible('/more/app-feedback'), true);
  assert.equal(betaDestinationVisible('/more/policies?policy=published'), true);
  assert.equal(betaGoalVisible('fees', '/more/setup/capabilities?task=fees'), false);
  assert.equal(betaGoalVisible('facilities', '/more/setup/capabilities?task=facilities'), true);
});
