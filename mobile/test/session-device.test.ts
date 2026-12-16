import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionDeviceSummary } from '../src/auth/session-device';

test('session summaries distinguish common browser and device hints without inventing unknown identities', () => {
  assert.equal(sessionDeviceSummary('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/157.0.0.0 Safari/537.36'), 'Chrome-compatible browser · Mac or iPad');
  assert.equal(sessionDeviceSummary('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari-compatible browser · iPhone');
  assert.equal(sessionDeviceSummary('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0'), 'Edge · Windows');
  assert.equal(sessionDeviceSummary('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 SamsungBrowser/25.0'), 'Samsung Internet · Android');
  assert.equal(sessionDeviceSummary('CustomClient/1.0'), 'Unknown app or browser');
  assert.equal(sessionDeviceSummary(null), 'Device information unavailable');
  assert.equal(sessionDeviceSummary('   '), 'Device information unavailable');
});
