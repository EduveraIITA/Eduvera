import assert from 'node:assert/strict';
import test from 'node:test';
import { campusStreamHealthy, setCampusStreamHealthy, subscribeCampusStreamHealth } from '../src/lib/campus-stream-health';

test('a healthy subscription lease applies only to its account and expires after a silent peer exits', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const changes: boolean[] = [];
  const stop = subscribeCampusStreamHealth('one', () => changes.push(campusStreamHealthy('one')));
  try {
    assert.equal(campusStreamHealthy('one'), false);
    setCampusStreamHealthy('one', true);
    assert.equal(campusStreamHealthy('other'), false);
    t.mock.timers.tick(20_000);
    setCampusStreamHealthy('one', true);
    t.mock.timers.tick(44_000);
    assert.equal(campusStreamHealthy('one'), true);
    t.mock.timers.tick(1_001);
    assert.equal(campusStreamHealthy('one'), false);
    assert.deepEqual(changes, [true, false]);
    setCampusStreamHealthy('one', true);
    setCampusStreamHealthy('one', false);
    assert.deepEqual(changes, [true, false, true, false]);
  } finally {
    setCampusStreamHealthy('one', false);
    stop();
  }
});
