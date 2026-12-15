import assert from 'node:assert/strict';
import test from 'node:test';
import { timetableCampusRoute, timetableClassChoices } from '../src/lib/timetable-class-campus';

test('class choices follow the selected campus while preserving an exact linked class', () => {
  const classrooms = [{ id: 'a', name: 'Class 4 A', campus_id: 'north' },
    { id: 'b', name: 'Class 4 B', campus_id: 'south' }, { id: 'c', name: 'Class 4 C', campus_id: null }];
  const campuses = [{ id: 'north', name: 'North' }, { id: 'south', name: 'South' }];
  assert.deepEqual(timetableClassChoices(classrooms, campuses, '').map(row => row.value), ['a', 'b', 'c']);
  assert.deepEqual(timetableClassChoices(classrooms, campuses, 'north'), [{ value: 'a', label: 'Class 4 A · North' }]);
  assert.deepEqual(timetableClassChoices(classrooms, campuses, 'north', 'b').map(row => row.value), ['a', 'b']);
  assert.deepEqual(timetableClassChoices(classrooms, campuses, 'foreign'), []);
  assert.deepEqual(timetableClassChoices(classrooms, undefined, 'north'), []);
  assert.deepEqual(timetableCampusRoute('north', true), { campus_id: 'north', campus_context: 'shared' });
});
