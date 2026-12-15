import assert from 'node:assert/strict';
import test from 'node:test';
import { browserCalendarDay, browserLocalDateTime, browserLocalDateTimeIso, browserLocalMinute, campusTimeResolution, formatCampusDateTime } from '../src/lib/browser-temporal';
test('browser calendar dates preserve leap days without UTC/day shifting', () => {
  assert.equal(browserCalendarDay('2028-02-29'), true);
  for (const value of ['2026-02-29', '2026-13-01', '2026-10-32', '2026-1-01', '']) assert.equal(browserCalendarDay(value), false);
});
test('device-local date/time values round-trip an exact instant including seconds and milliseconds', () => {
  const original = '2026-10-29T03:24:38.123Z'; assert.equal(browserLocalDateTimeIso(browserLocalDateTime(original)), original);
  assert.equal(browserLocalDateTime('invalid'), '');
  for (const value of ['2026-02-29T12:00', '2026-10-29T24:00', '2026-10-29T12:60', '2026-10-29T12:00:60', '2026-10-29T12:00Z', '']) assert.equal(browserLocalDateTimeIso(value), null);
});
test('browser local date/time changes preserve exact minimum and maximum boundaries', () => {
  const instant = new Date('2026-10-29T03:24:38.123Z'), local = browserLocalDateTime(instant);
  assert.equal(browserLocalDateTimeIso(local, instant, instant), instant.toISOString());
  assert.equal(browserLocalDateTimeIso(local, new Date(instant.getTime() + 1)), null);
  assert.equal(browserLocalDateTimeIso(local, undefined, new Date(instant.getTime() - 1)), null);
});
test('browser date/time refuses a nonexistent device-local DST time instead of moving the selected hour', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    assert.equal(browserLocalDateTimeIso('2026-03-08T02:30'), null);
    assert.equal(browserLocalDateTimeIso('2026-03-08T03:30'), '2026-03-08T07:30:00.000Z');
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});

test('campus controls preserve the campus wall time and exact instant independently of device zone', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const instant = '2026-11-12T09:00:38.123Z';
    assert.equal(browserLocalDateTime(instant, 'UTC'), '2026-11-12T09:00:38.123');
    const campus = browserLocalDateTime(instant, 'Asia/Kolkata');
    assert.equal(campus, '2026-11-12T14:30:38.123');
    assert.equal(browserLocalDateTimeIso(campus, undefined, undefined, 'Asia/Kolkata'), instant);
    assert.equal(browserLocalDateTimeIso(campus, new Date(Date.parse(instant) + 1), undefined, 'Asia/Kolkata'), null);
    assert.equal(browserLocalDateTimeIso(campus, undefined, new Date(instant), 'Asia/Kolkata'), instant);
    assert.match(formatCampusDateTime(instant, 'UTC'), /9:00.*UTC/i);
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});

test('campus wall times reject daylight-saving gaps and repeated hours', () => {
  assert.equal(browserLocalDateTimeIso('2026-03-08T02:30', undefined, undefined, 'America/New_York'), null);
  assert.equal(browserLocalDateTimeIso('2026-11-01T01:30', undefined, undefined, 'America/New_York'), null);
  assert.equal(browserLocalDateTimeIso('2026-03-08T03:30', undefined, undefined, 'America/New_York'), '2026-03-08T07:30:00.000Z');
  assert.equal(browserLocalDateTimeIso('2026-10-04T02:15', undefined, undefined, 'Australia/Lord_Howe'), null);
  assert.equal(browserLocalDateTimeIso('2026-11-01T01:30', undefined, undefined, 'Invalid/Zone'), null);
});

test('planned minute display keeps the right civil day and presents exact interval bounds', () => {
  const instant = '2026-12-13T18:29:38.123Z';
  assert.equal(browserLocalMinute(instant, 'Asia/Kolkata'), '2026-12-13T23:59');
  assert.equal(browserLocalMinute(instant, 'Asia/Kolkata', true), '2026-12-14T00:00');
  assert.equal(browserLocalMinute('2026-12-13T18:30:00Z', 'Asia/Kolkata', true), '2026-12-14T00:00');
  assert.equal(browserLocalMinute('invalid', 'Asia/Kolkata'), '');
  assert.equal(browserLocalDateTimeIso('2026-12-14T00:00', new Date(instant), undefined, 'Asia/Kolkata'), '2026-12-13T18:30:00.000Z');
  assert.equal(browserLocalDateTimeIso('2026-12-13T23:59', new Date(instant), undefined, 'Asia/Kolkata'), null);
  assert.equal(formatCampusDateTime(instant, 'UTC'), '13 Dec 2026 · 6:29 PM UTC');
  assert.equal(formatCampusDateTime(instant, 'Wrong/Zone'), 'Time unavailable');
});

test('campus evidence resolution filters exact bounds without choosing a repeated time implicitly', () => {
  const resolution = campusTimeResolution('2026-11-01T01:30:06.123', 'America/New_York', new Date('2026-11-01T05:30:06.124Z'));
  assert.equal(resolution.instant, null);
  assert.deepEqual(resolution.choices, [{ value: '2026-11-01T06:30:06.123Z', label: 'Later occurrence · GMT-5' }]);
  assert.deepEqual(campusTimeResolution('2026-03-08T02:30', 'America/New_York'), { instant: null, choices: [] });
  assert.equal(campusTimeResolution('2026-04-05T01:45', 'Australia/Lord_Howe').choices.length, 2);
});
