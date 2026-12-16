import assert from 'node:assert/strict';
import test from 'node:test';
import { syntheticAttendancePortraits, syntheticAttendancePreviewAllowed } from '../src/lib/academic-attendance-synthetic-preview';

const students = Array.from({ length: 50 }, (_, i) => ({ id: `student-${i}`, image: `${String(i + 1).padStart(2, '0')}.jpg` }));
const manifest = { schoolId: 'school', classId: 'class', date: '2026-12-14', students };
const scope = { schoolId: 'school', classId: 'class', date: manifest.date, learnerIds: students.map(row => row.id) };
test('portrait preview is explicitly enabled in local web development only', () => {
  const local = { hostname: 'localhost', search: '?syntheticAttendancePhotos=1' };
  assert.equal(syntheticAttendancePreviewAllowed(true, 'web', local), true);
  for (const [dev, platform, location] of [[false, 'web', local], [true, 'ios', local], [true, 'web', { ...local, hostname: 'remote.example' }], [true, 'web', { ...local, search: '' }], [true, 'web', { ...local, search: '?syntheticAttendancePhotos=1&syntheticAttendancePhotos=1' }]] as const) assert.equal(syntheticAttendancePreviewAllowed(dev, platform, location), false);
});
test('manifest binds all and only the exact synthetic roster and local fixed image names', () => {
  assert.equal(syntheticAttendancePortraits(manifest, scope)?.['student-0'], '/test-fixtures/attendance-50/01.jpg');
  for (const altered of [{ ...scope, classId: 'other' }, { ...scope, schoolId: 'other' }, { ...scope, date: '2026-12-15' }, { ...scope, learnerIds: scope.learnerIds.slice(1) }]) assert.equal(syntheticAttendancePortraits(manifest, altered), null);
  for (const altered of [[...students.slice(1), students[1]], [{ ...students[0], image: 'https://example.com/01.jpg' }, ...students.slice(1)], [{ ...students[0], image: '../01.jpg' }, ...students.slice(1)], [{ ...students[0], image: '02.jpg' }, ...students.slice(1)]]) assert.equal(syntheticAttendancePortraits({ ...manifest, students: altered }, scope), null);
});
