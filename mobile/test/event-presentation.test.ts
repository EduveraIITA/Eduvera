import assert from 'node:assert/strict';
import test from 'node:test';
import { eventPlaceLabel, eventSessionWindow } from '../src/lib/event-presentation';

test('event place text distinguishes an unnamed linked place from no place', () => {
 assert.equal(eventPlaceLabel('  Auditorium  ', 'id'), 'Auditorium');
 assert.equal(eventPlaceLabel('', 'id'), 'Linked place · name unavailable');
 assert.equal(eventPlaceLabel('  ', null), 'Not specified');
 assert.equal(eventPlaceLabel(undefined, undefined), 'Not specified');
});
test('event session range keeps local dates and nonzero seconds without repeating the same day', () => {
 const start = new Date(2026, 11, 16, 9, 0, 0).toISOString();
 const end = new Date(2026, 11, 16, 10, 30, 0).toISOString();
 const day = new Date(start).toLocaleDateString(undefined, {day:'numeric',month:'short',year:'numeric'});
 const time = (value: string) => new Date(value).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit'});
 assert.equal(eventSessionWindow(start, end), `${day} · ${time(start)} – ${time(end)}`);
 const next = new Date(2026, 11, 17, 1, 30, 0).toISOString();
 assert.match(eventSessionWindow(start, next), new RegExp(new Date(next).toLocaleDateString(undefined, {day:'numeric',month:'short',year:'numeric'})));
 const withSeconds = new Date(2026, 11, 16, 10, 30, 17).toISOString();
 assert.ok(eventSessionWindow(start, withSeconds).includes(new Date(withSeconds).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit',second:'2-digit'})));
 const withFraction = new Date(2026, 11, 16, 10, 30, 17, 141).toISOString();
 assert.ok(eventSessionWindow(start, withFraction).includes(new Date(withFraction).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit',second:'2-digit'})));
 assert.ok(!eventSessionWindow(start, withFraction).includes('141'));
 assert.equal(eventSessionWindow('bad', 'bad-end'), 'bad – bad-end');
});

test('fall-back range distinguishes two identical local clock times by their offsets', () => {
 const original = process.env.TZ;
 try {
  process.env.TZ = 'America/New_York';
  const label = eventSessionWindow('2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z');
  assert.match(label, /UTC−04:00/); assert.match(label, /UTC−05:00/);
  const normal = eventSessionWindow('2026-11-02T15:30:00.000Z', '2026-11-02T16:30:00.000Z');
  assert.doesNotMatch(normal, /UTC[+−]/);
 } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('linked venue and explicit campus clocks override device-local display', () => {
  assert.equal(eventPlaceLabel('', 'id', 'South Campus · Hall'), 'South Campus · Hall');
  const label = eventSessionWindow('2030-10-07T08:15:00Z','2030-10-07T08:45:00Z','Pacific/Honolulu');
  assert.match(label,/Oct/);
  assert.match(label,/Pacific\/Honolulu/);
  assert.match(label,/10:15|22:15/);
 assert.match(eventSessionWindow('2030-10-07T08:15:00Z','2030-10-07T08:45:00Z','Pacific/Honolulu','en-GB'), /22:15/);
 assert.match(eventSessionWindow('2030-10-07T08:15:00Z','2030-10-07T08:45:00Z','Pacific/Honolulu','en-US'), /10:15/);
});
