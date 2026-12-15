import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmsRoomExamSetup, roomExamSetupBody, validRoomExamSetup } from '../src/lib/room-exam-setup';
import { examRoomChoice } from '../src/lib/assessment-authoring';

test('room setup preserves omitted values and supports explicit clearing', () => {
  const saved = { exam_capacity: 24, av_notes: 'HDMI' };
  assert.deepEqual(roomExamSetupBody(true, saved, { examSeats: '24', avNotes: ' HDMI ' }, '40'), {});
  assert.deepEqual(roomExamSetupBody(true, saved, { examSeats: '', avNotes: '' }, '40'), { exam_capacity: null, av_notes: null });
  assert.throws(() => roomExamSetupBody(undefined, {}, { examSeats: '24', avNotes: '' }, '40'), /unavailable/);
  assert.throws(() => roomExamSetupBody(true, saved, { examSeats: '24', avNotes: 'HDMI' }, '25', { exam_capacity: 30 }), /exceed/);
});

test('retained creation requires valid exact room details', () => {
  const request = { capacity: 40, exam_capacity: 24, av_notes: 'HDMI' };
  assert.ok(validRoomExamSetup(request));
  assert.ok(confirmsRoomExamSetup({ exam_capacity: 24, av_notes: 'HDMI' }, request));
  assert.equal(confirmsRoomExamSetup({ exam_capacity: 24 }, request), false);
  assert.equal(validRoomExamSetup({ ...request, exam_capacity: 41 }), false);
  assert.equal(validRoomExamSetup({ ...request, exam_capacity: '24' }), false);
});

test('exam room choices advertise the seat limit and retain the campus label', () => {
  const room = { id: 'room', name: 'Hall 1', campus_name: 'North', capacity: 40, exam_capacity: 24 };
  assert.deepEqual(examRoomChoice(room), { value: 'room', label: 'North › Hall 1 · 24 exam seats' });
  assert.deepEqual(examRoomChoice({ ...room, code: 'PLACE_0123456789ABCDEF0123456789ABCDEF', location_label: 'North › East Wing › Hall 1' }),
    { value: 'room', label: 'North › East Wing › Hall 1 (89ABCDEF) · 24 exam seats' });
  assert.match(examRoomChoice({ ...room, exam_capacity: null }).label, /40 exam seats/);
  assert.match(examRoomChoice({ id: 'room', name: 'Hall 1' }).label, /Capacity not recorded/);
});
