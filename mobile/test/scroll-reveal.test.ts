import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustedRevealOffset, revealIsVisible } from '../src/lib/scroll-reveal';

test('leading reveal starts tucked away and preserves an existing feed position', () => {
  assert.equal(adjustedRevealOffset(0, 0, 350, false), 350);
  assert.equal(adjustedRevealOffset(120, 0, 350, false), 470);
  assert.equal(revealIsVisible(350, 350), false);
  assert.equal(revealIsVisible(150, 350), true);
});
test('reveal keeps the revealed fraction on resize and resets for different campus or absence', () => {
  assert.equal(adjustedRevealOffset(100, 400, 320, true), 80);
  assert.equal(adjustedRevealOffset(100, 400, 320, false), 320);
  assert.equal(adjustedRevealOffset(500, 400, 0, false), 100);
  assert.equal(revealIsVisible(0, 0), false);
});
