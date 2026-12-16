import assert from 'node:assert/strict';
import test from 'node:test';
import { participationRegisterPresentation } from '../src/lib/participation-register-presentation';

test('daily class register describes a day rather than the midnight storage interval', () => {
  assert.deepEqual(participationRegisterPresentation('daily_class'), { subtitle: 'Daily attendance', showInterval: false });
  for (const source of ['scheduled_session', 'activity', 'event', 'examination', 'unknown', undefined]) {
    assert.deepEqual(participationRegisterPresentation(source), { subtitle: 'Activity attendance', showInterval: true });
  }
});
