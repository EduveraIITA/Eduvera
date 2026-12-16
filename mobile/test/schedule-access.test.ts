import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceArea, WorkspaceAreaSurface, WorkspaceManifest } from '../../packages/contracts/src/workspace';
import { nativeCalendarContributedDestination, nativeCalendarSourceScope, nativeCalendarTimetableDestination, nativeRelationshipTimetableMatches, nativeRelationshipTimetablePath, nativeScheduleAttendanceDestination, nativeScheduleDestination, nativeScheduleOptions, nativeScheduleSourceAccess, resolveNativeScheduleAccess } from '../src/lib/schedule-access';

const relationship = (prefix: 'calendar' | 'schedule', kind: 'self' | 'dependent', id: string): WorkspaceAreaSurface => ({
  key: `${prefix}:${kind}:${id}`, label: `${id} schedule`, href: `/areas/${prefix === 'calendar' ? 'calendar' : 'timetable/schedule'}?scope=${kind}&student_id=${id}`,
  capabilities: ['read'], scopes: [{ kind, id, label: id }],
});
const surface = (key: string): WorkspaceAreaSurface => ({ key, label: key, href: `/areas/calendar?surface=${key}`, capabilities: ['read'], scopes: [] });
function manifest(calendar: WorkspaceAreaSurface[], timetable = calendar.filter(item => item.key.startsWith('calendar:')).map(item => ({ ...item, key: item.key.replace('calendar:', 'schedule:') }))): WorkspaceManifest {
  const area = (key: string, surfaces: WorkspaceAreaSurface[]): WorkspaceArea => ({ key, label: key, href: `/areas/${key}`, capabilities: [], scopes: [], surfaces });
  return { context: { actor_user_id: 'actor', institution_id: 'campus', environment: { kind: 'live' } }, areas: [area('calendar', calendar), area('timetable', timetable)] } as unknown as WorkspaceManifest;
}

test('academic attendance opens the authorized date queue without guessing a class or session', () => {
  const base = manifest([], [surface('schedule')]);
  const registers = { ...surface('registers'), href: '/areas/attendance/registers' };
  const source = { ...base, areas: [...base.areas, { key: 'attendance', label: 'Attendance', href: '/areas/attendance', capabilities: [], scopes: [], surfaces: [registers] }] };
  const academic = { source: 'academic', id: 'occurrence-a', local_date: '2026-12-14', attendance_mode: 'roll_call', can_open_register: true };
  assert.deepEqual(nativeScheduleAttendanceDestination(source, academic), { href: '/areas/attendance/registers?date=2026-12-14', label: 'Open registers for this date', summary: 'Registers for this date' });
  assert.deepEqual(nativeScheduleAttendanceDestination(source, { ...academic, source: 'activity' }), { href: '/areas/attendance/registers?date=2026-12-14&occurrence_id=occurrence-a', label: 'Open participant register', summary: 'Participant register' });
  for (const owner of ['event', 'examination']) assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, source: owner })?.href, '/areas/attendance/registers?date=2026-12-14&occurrence_id=occurrence-a');
  assert.equal(nativeScheduleAttendanceDestination(base, academic), null);
  const coordinatorOnly = { ...source, areas: source.areas.map(area => area.key === 'attendance' ? { ...area, surfaces: [{ ...registers, key: 'coordination' }] } : area) };
  assert.equal(nativeScheduleAttendanceDestination(coordinatorOnly, academic), null);
  assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, can_open_register: false }), null);
  assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, can_open_register: undefined }), null);
  assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, attendance_mode: 'none' }), null);
  assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, source: 'unrecognized' }), null);
  assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, source: 'activity', id: '' }), null);
  for (const date of ['', '2026-02-30', '2026-13-01', '14-12-2026']) assert.equal(nativeScheduleAttendanceDestination(source, { ...academic, local_date: date }), null, date);
});

test('an academic occurrence only offers planning when the current manifest grants that surface', () => {
  const teacher = manifest([], [surface('schedule')]);
  const manager = manifest([], [surface('schedule'), surface('planning')]);
  const target = '/areas/timetable/planning?class=class-a&date=2026-12-14';
  assert.equal(nativeScheduleSourceAccess(teacher, target), 'planning_restricted');
  assert.equal(nativeScheduleSourceAccess(manager, target), 'available');
  assert.equal(nativeScheduleSourceAccess(manager, `${target}&school=other`), 'invalid');
  assert.equal(nativeScheduleSourceAccess(manager, `${target}&school=campus&school=other`), 'invalid');
  assert.equal(nativeScheduleSourceAccess(teacher, '/areas/events/assigned?event=event-a'), 'available');
  assert.equal(nativeScheduleSourceAccess(teacher, '//other.example/path'), 'invalid');
});

test('explicit child context selects only its own parent timetable adapter even when actor has campus management', () => {
  const source = manifest([surface('manage'), relationship('calendar', 'dependent', 'child-a'), relationship('calendar', 'dependent', 'child-b')]);
  const chosen = resolveNativeScheduleAccess(source, '/areas/calendar?scope=dependent&student_id=child-b')!;
  assert.equal(chosen.kind, 'dependent'); assert.equal(chosen.studentId, 'child-b');
  assert.equal(nativeRelationshipTimetablePath(chosen, '2026-10-27'), '/api/v1/screens/parent/timetable/week/?date=2026-10-27&student_id=child-b');
  assert.equal(nativeRelationshipTimetableMatches({ student: { id: 'child-b' } }, chosen), true);
  assert.equal(nativeRelationshipTimetableMatches({ student: { id: 'child-a' } }, chosen), false);
  assert.equal(nativeRelationshipTimetableMatches({ items: [] }, chosen), false);
});

test('fragment focus never becomes part of a final relationship identity or route path',()=>{
  const source=manifest([relationship('calendar','dependent','child-a')]);
  assert.equal(resolveNativeScheduleAccess(source,'/areas/calendar?scope=dependent&student_id=child-a#day-detail')?.studentId,'child-a');
  assert.equal(resolveNativeScheduleAccess(source,'/areas/timetable/schedule?scope=dependent&student_id=child-a#period-detail')?.studentId,'child-a');
  assert.equal(nativeScheduleOptions(source,'/areas/calendar#day-detail').length,1);
});

test('self adapter is selected from exact contributed student identity and verifies its returned identity', () => {
  const source = manifest([relationship('calendar', 'self', 'learner')]);
  const chosen = resolveNativeScheduleAccess(source, '/areas/timetable/schedule?scope=self&student_id=learner')!;
  assert.equal(nativeRelationshipTimetablePath(chosen, '2026-10-27'), '/api/v1/screens/student/timetable/week/?date=2026-10-27');
  assert.equal(nativeRelationshipTimetableMatches({ student: { id: 'learner' } }, chosen), true);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/timetable/schedule?scope=self'), null);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/timetable/schedule?scope=self&student_id=another'), null);
});

test('several children require an explicit choice and never fall back to an acting-person agenda', () => {
  const source = manifest([relationship('calendar', 'dependent', 'a'), relationship('calendar', 'dependent', 'b')]);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar'), null);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar?scope=dependent'), null);
  assert.equal(nativeScheduleOptions(source, '/areas/calendar').length, 2);
  assert.equal(resolveNativeScheduleAccess(manifest([relationship('calendar', 'dependent', 'only')]), '/areas/calendar?scope=dependent')?.studentId, 'only');
});

test('key alone cannot grant relationship access without matching server scope evidence', () => {
  const forged = relationship('calendar', 'dependent', 'child');
  const source = manifest([{ ...forged, scopes: [{ kind: 'dependent', id: 'another' }] }]);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar?scope=dependent&student_id=child'), null);
  assert.equal(nativeScheduleOptions(source, '/areas/calendar').length, 0);
});

test('foreign, incomplete, duplicate or mixed scope parameters fail closed', () => {
  const source = manifest([surface('assigned'), surface('manage'), relationship('calendar', 'dependent', 'child')]);
  for (const query of ['scope=other', 'student_id=child', 'scope=dependent&student_id=unknown', 'scope=dependent&student_id=child&surface=manage', 'scope=dependent&scope=self&student_id=child', 'scope=dependent&student_id=child&student_id=other', 'surface=planning', 'surface=']) {
    assert.equal(resolveNativeScheduleAccess(source, `/areas/calendar?${query}`), null, query);
  }
  assert.equal(resolveNativeScheduleAccess(source, '/areas/timetable/planning?scope=dependent&student_id=child'), null);
});

test('acting-person activity adapter requires its own contributed responsibility surface', () => {
  const source = manifest([surface('assigned'), surface('manage'), surface('availability')], [{ ...surface('schedule'), href: '/areas/timetable/schedule' }]);
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar')?.kind, 'assigned');
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar?surface=manage')?.kind, 'manage');
  assert.equal(resolveNativeScheduleAccess(source, '/areas/calendar?surface=availability')?.kind, 'availability');
  const chosen = resolveNativeScheduleAccess(source, '/areas/timetable/schedule')!;
  assert.equal(chosen.kind, 'assigned'); assert.equal(nativeRelationshipTimetablePath(chosen, '2026-10-27'), null);
  assert.equal(resolveNativeScheduleAccess(manifest([], []), '/areas/calendar'), null);
});

test('Calendar prefers one exact own learner only over self-only assigned responsibility', () => {
  const self = relationship('calendar', 'self', 'learner');
  const assigned = { ...surface('assigned'), scopes: [{ kind: 'self' as const, id: 'learner' }] };
  assert.equal(resolveNativeScheduleAccess(manifest([assigned, self]), '/areas/calendar')?.kind, 'self');
  assert.equal(resolveNativeScheduleAccess(manifest([surface('assigned'), self]), '/areas/calendar')?.kind, 'assigned');
  assert.equal(resolveNativeScheduleAccess(manifest([assigned, surface('manage'), self]), '/areas/calendar')?.kind, 'assigned');
  assert.equal(resolveNativeScheduleAccess(manifest([assigned, self, relationship('calendar', 'dependent', 'child')]), '/areas/calendar')?.kind, 'assigned');
});

test('Calendar source links require exact independently contributed domain scope and path', () => {
  const base = manifest([relationship('calendar', 'dependent', 'child')]);
  const selected = resolveNativeScheduleAccess(base, '/areas/calendar?scope=dependent&student_id=child')!;
  const area = (key: string, keyStem: string, href: string): WorkspaceArea => ({ key, label: key, href, capabilities: [], scopes: [], surfaces: [{ key: `${keyStem}:dependent:child`, label: key, href, capabilities: [], scopes: [{ kind: 'dependent', id: 'child' }] }] });
  assert.equal(nativeCalendarContributedDestination(base, selected, 'events'), undefined);
  const source = { ...base, areas: [...base.areas, area('events', 'calendar', '/areas/events/calendar?scope=dependent&student_id=child')] };
  assert.equal(nativeCalendarContributedDestination(source, selected, 'events'), '/areas/events/calendar?scope=dependent&student_id=child');
  for (const href of ['https://foreign.test/areas/events/calendar?scope=dependent&student_id=child', '/areas/events/manage?scope=dependent&student_id=child', '/areas/events/calendar?scope=dependent&student_id=another', '/areas/events/calendar?scope=dependent&scope=self&student_id=child']) {
    const changed = { ...source, areas: source.areas.map(item => item.key === 'events' ? area('events', 'calendar', href) : item) };
    assert.equal(nativeCalendarContributedDestination(changed, selected, 'events'), undefined, href);
  }
  const emptyScope = { ...source, areas: source.areas.map(item => item.key === 'events' ? { ...item, surfaces: item.surfaces.map(item => ({ ...item, scopes: [] })) } : item) };
  assert.equal(nativeCalendarContributedDestination(emptyScope, selected, 'events'), undefined);
});

test('Calendar availability grants no Events or Assessments and timetable links retain exact person', () => {
  const source = manifest([surface('availability')]);
  const availability = resolveNativeScheduleAccess(source, '/areas/calendar')!;
  assert.equal(nativeCalendarSourceScope(source, availability).includeDining, true);
  assert.equal(nativeCalendarSourceScope(source, availability).eventHref, undefined);
  assert.equal(nativeCalendarSourceScope(source, availability).assessmentHref, undefined);
  assert.equal(nativeCalendarTimetableDestination(source, availability, new URLSearchParams()), null);
  const family = manifest([relationship('calendar', 'dependent', 'child')], [relationship('schedule', 'dependent', 'child')]);
  const selected = resolveNativeScheduleAccess(family, '/areas/calendar?scope=dependent&student_id=child')!;
  const href = nativeCalendarTimetableDestination(family, selected, new URLSearchParams({ date: '2026-11-01', view: 'month', q: 'private search', class_section_id: 'class-a' }))!;
  const params = new URLSearchParams(href.split('?')[1]);
  assert.equal(params.get('student_id'), 'child'); assert.equal(params.get('scope'), 'dependent');
  assert.equal(params.get('date'), '2026-11-01'); assert.equal(params.get('class_section_id'), 'class-a');
  assert.equal(params.has('view'), false); assert.equal(params.has('q'), false);
});

test('changing timetable relationships retains a campus filter without changing the selected student', () => {
  const current = new URLSearchParams({ scope: 'dependent', student_id: 'old-child', date: '2026-11-01', campus_id: 'branch', campus_context: 'shared' });
  const destination = nativeScheduleDestination('/areas/timetable/schedule?scope=dependent&student_id=chosen-child', current);
  const params = new URL(destination, 'https://thatcampus.invalid').searchParams;
  assert.equal(params.get('student_id'), 'chosen-child');
  assert.equal(params.get('campus_id'), 'branch');
  assert.equal(params.get('campus_context'), 'shared');
  const calendar = nativeScheduleDestination('/areas/calendar?scope=dependent&student_id=chosen-child', current);
  assert.equal(new URL(calendar, 'https://thatcampus.invalid').searchParams.has('campus_id'), false);
});

test('scoped timetable needs a server-contributed campus, building or department scope', () => {
  const href = '/areas/timetable/schedule?surface=scope-area';
  const supplied: WorkspaceAreaSurface = { key: 'scope-area', label: 'Campus & building schedules', href,
    capabilities: ['schedule.scope.view'], scopes: [{ kind: 'space', id: 'building-a' }] };
  assert.equal(resolveNativeScheduleAccess(manifest([], [supplied]), href)?.kind, 'scope-area');
  assert.equal(resolveNativeScheduleAccess(manifest([], [{ ...supplied, scopes: [{ kind: 'department', id: 'department-a' }] }]), href)?.kind, 'scope-area');
  assert.equal(resolveNativeScheduleAccess(manifest([], [supplied]), '/areas/timetable/schedule')?.kind, 'scope-area');
  assert.equal(resolveNativeScheduleAccess(manifest([], [{ ...supplied, scopes: [{ kind: 'institution', id: 'school' }] }]), href), null);
  assert.equal(resolveNativeScheduleAccess(manifest([], [supplied]), href + '&surface=other'), null);
  assert.equal(resolveNativeScheduleAccess(manifest([], [{ ...supplied, capabilities: ['timetable.view'] }]), href), null);
});
