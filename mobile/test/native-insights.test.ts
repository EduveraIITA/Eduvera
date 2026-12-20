import assert from 'node:assert/strict';
import test from 'node:test';
import type { AnalyticsOverview } from '../../packages/contracts/src/wire/features/analytics/api';
import type { WorkspaceAreaSurface, WorkspaceManifest } from '../../packages/contracts/src/workspace';
import { campusComparisonHref, campusComparisonOptions, campusComparisonSelection, campusComparisonSharesPeriod, changeCampusComparisonSelection, insightsAttendanceDetail, nativeInsightsAnalyticsPath, nativeInsightsContextHref, nativeInsightsFilters, nativeInsightsHref, nativeInsightsOptions, nativeInsightsResponseMatches, nativeInsightsRoute, nativeInsightsTeachingPeriodsMatch, nativeInsightsTeachingPeriodsPath, resolveNativeInsightsAccess } from '../src/lib/native-insights';

const staff = (kind: 'institution' | 'assigned'): WorkspaceAreaSurface => ({ key: kind, label: kind, href: `/areas/insights?scope=${kind}`, capabilities: [], scopes: [] });
const learner = (kind: 'self' | 'dependent', studentId: string): WorkspaceAreaSurface => ({ key: `overview:${kind}:${studentId}`, label: studentId, href: `/areas/insights?scope=${kind}&student_id=${studentId}`, capabilities: [], scopes: [{ kind, id: studentId, label: `Learner ${studentId}` }] });
const manifest = (surfaces: WorkspaceAreaSurface[] = [staff('institution'), staff('assigned'), learner('self', 'me'), learner('dependent', 'child-a'), learner('dependent', 'child-b')]): WorkspaceManifest => ({ context: { actor_user_id: 'actor', institution_id: 'school', environment: { kind: 'live' } }, areas: [{ key: 'insights', label: 'Insights', href: '/areas/insights', capabilities: [], scopes: [], surfaces }] }) as unknown as WorkspaceManifest;
const source = manifest();
test('attendance summary distinguishes no records, excused-only records, missing data and zero attendance', () => {
  assert.equal(insightsAttendanceDetail({ attended: 0, denominator: 0, recorded: 0, excused: 0 }, false), 'No attendance recorded in this period');
  assert.equal(insightsAttendanceDetail({ attended: 0, denominator: 0, recorded: 3, excused: 3 }, false), 'Only excused attendance recorded');
  assert.equal(insightsAttendanceDetail({ attended: 0, denominator: 3, recorded: 3, excused: 0 }, false), '0 of 3 student-days attended');
  assert.equal(insightsAttendanceDetail({ attended: 1.5, denominator: 3, recorded: 3, excused: 0 }, true), '1.5 of 3 days attended');
  assert.equal(insightsAttendanceDetail({ attended: 1234567, denominator: 2345678, recorded: 2345678, excused: 0 }, false, 'en-US'), '1,234,567 of 2,345,678 student-days attended');
  assert.equal(insightsAttendanceDetail({ attended: NaN, denominator: 0, recorded: 0, excused: 0 }, false), 'Attendance details unavailable');
});
const access = (scope: string, studentId?: string) => {
  const result = resolveNativeInsightsAccess(source, `/areas/insights?${new URLSearchParams({ scope, ...(studentId ? { student_id: studentId } : {}) })}`);
  assert.ok(result); return result;
};
const institution = access('institution'), assigned = access('assigned'), dependent = access('dependent', 'child-b');
const response = (portal: AnalyticsOverview['portal'] = 'principal'): AnalyticsOverview => ({ portal, generated_at: '2026-10-28T09:00:00Z', student: null, selected_student: null,
  term: { id: 'term', name: 'Current term', starts_on: '2026-07-01', ends_on: '2026-12-31', attendance_threshold: 75 },
  range: { period: 'term', from: '2026-07-01', to: '2026-10-28', capped: false }, scope_label: 'All classes', classes: [{ id: 'class-a', name: 'Class A' }], selected_class_id: null,
  institution: null, registers: null, attendance: null, assessments: null });

test('campus comparison fetches exact institution reports without inherited class or workspace filters', () => {
  const north = '12345678-1234-4234-8234-123456789abc';
  const south = '56781234-1234-4234-8234-123456789abc';
  assert.deepEqual(campusComparisonOptions([{ id: north, name: 'North' }, { id: north, name: 'North duplicate' },
    { id: south, name: 'South' }, { id: 'bad', name: 'Wrong ID' }]), [{ value: south, label: 'South' }]);
  assert.equal(campusComparisonHref(assigned, north, '30'), null);
  assert.equal(campusComparisonHref(institution, '', '30'), null);
  const href = campusComparisonHref(institution, north, '30');
  assert.ok(href);
  assert.equal(nativeInsightsAnalyticsPath('school', institution, href), `/api/v1/schools/school/analytics/principal/?period=30&campus_id=${north}`);
  const report = { ...response(), school_id: 'school', campus_id: north, range: { ...response().range, period: '30' as const } };
  assert.equal(nativeInsightsResponseMatches(report, 'school', institution, href), true);
  assert.equal(nativeInsightsResponseMatches({ ...report, campus_id: south }, 'school', institution, href), false);
  assert.equal(nativeInsightsResponseMatches({ ...report, school_id: 'different' }, 'school', institution, href), false);
});

test('campus comparison withholds results if the reports cover different terms or dates', () => {
  const first = response();
  assert.equal(campusComparisonSharesPeriod(first, response()), true);
  assert.equal(campusComparisonSharesPeriod(first, { ...first, range: { ...first.range, to: '2026-10-29' } }), false);
  assert.equal(campusComparisonSharesPeriod(first, { ...first, term: { ...first.term, id: 'another-term' } }), false);
  const withSnapshot = { ...first, institution: { as_of: '2026-10-29', enrollment_as_of: '2026-10-28', students: 0,
    configured_classes: 0, populated_classes: 0, average_class_size: null, teaching_staff: 0, non_teaching_staff: 0, students_per_teacher: null, classes: [] } };
  assert.equal(campusComparisonSharesPeriod(withSnapshot, { ...withSnapshot,
    institution: { ...withSnapshot.institution, enrollment_as_of: '2026-10-27' } }), false);
});

test('three-campus selection swaps occupied choices and removes unavailable campuses without duplication', () => {
  const options = ['north', 'south', 'main', 'east'].map(value => ({ value }));
  const values = (choices: string[], size: number) => campusComparisonSelection(options, choices, size).map(campus => campus.value);
  assert.deepEqual(values(['south', 'south', 'revoked'], 3), ['south', 'north', 'main']);
  assert.deepEqual(changeCampusComparisonSelection(['south', 'north', 'main'], 0, 'main'), ['main', 'north', 'south']);
  assert.deepEqual(changeCampusComparisonSelection(['south', 'north', 'main'], 2, 'east'), ['south', 'north', 'east']);
  assert.deepEqual(values(['south', 'north', 'east'], 2), ['south', 'north']);
  assert.deepEqual(campusComparisonSelection(options.slice(0, 2), ['main', 'south'], 3).map(item => item.value), ['south', 'north']);
});

test('institution and assigned links resolve to their own data reads instead of another chooser', () => {
  assert.equal(institution.audience, 'principal'); assert.equal(assigned.audience, 'teacher');
  assert.equal(nativeInsightsAnalyticsPath('school', institution, '/areas/insights?scope=institution'), '/api/v1/schools/school/analytics/principal/?period=term');
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, '/areas/insights?scope=assigned'), '/api/v1/schools/school/analytics/teacher/?period=term');
  assert.equal(resolveNativeInsightsAccess(source, '/areas/insights')?.kind, 'institution');
  assert.equal(resolveNativeInsightsAccess(manifest([staff('assigned')]), '/areas/insights')?.kind, 'assigned');
  assert.equal(resolveNativeInsightsAccess(manifest([learner('dependent', 'child'), learner('self', 'me')]), '/areas/insights')?.kind, 'self');
});

test('explicit invalid, duplicate and mixed scope selectors never substitute another context', () => {
  for (const search of ['scope=missing', 'scope=', 'scope=institution&student_id=child-b', 'scope=assigned&student_id=', 'student_id=child-b', 'scope=self&student_id=child-b', 'scope=dependent&student_id=foreign', 'scope=dependent&student_id=', 'scope=institution&scope=assigned', 'scope=institution&scope=institution', 'scope=dependent&student_id=child-b&student_id=child-b']) {
    assert.equal(resolveNativeInsightsAccess(source, `/areas/insights?${search}`), null, search);
  }
  assert.equal(resolveNativeInsightsAccess(manifest([staff('assigned')]), '/areas/insights?scope=institution'), null);
  assert.equal(resolveNativeInsightsAccess(source, '/areas/insights-pretend?scope=institution'), null);
});

test('relationship access requires exact contribution key, declared scope and destination identity', () => {
  assert.equal(dependent.studentId, 'child-b'); assert.equal(dependent.audience, 'parent'); assert.equal(dependent.contextLabel, 'Learner child-b insights');
  assert.equal(nativeInsightsHref(dependent), '/areas/insights?scope=dependent&student_id=child-b');
  const selected = resolveNativeInsightsAccess(manifest([learner('dependent', 'child-b')]), '/areas/insights?scope=dependent');
  assert.equal(selected?.studentId, 'child-b');
  const wrongScope = { ...learner('dependent', 'child-b'), scopes: [{ kind: 'dependent' as const, id: 'child-a' }] };
  const wrongHref = { ...learner('dependent', 'child-b'), href: '/areas/insights?scope=dependent&student_id=child-a' };
  assert.equal(nativeInsightsOptions(manifest([wrongScope, wrongHref])).length, 0);
  assert.equal(nativeInsightsOptions(manifest([staff('institution'), staff('institution')])).length, 0);
});

test('query order and retained reporting filters preserve the selected work context', () => {
  const href = '/areas/insights/attendance?period=90&compare=class&class=class-a&scope=assigned';
  assert.equal(resolveNativeInsightsAccess(source, href)?.kind, 'assigned');
  assert.deepEqual(nativeInsightsFilters(href, assigned), { period: '90', classId: 'class-a', comparison: 'class' });
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, href), '/api/v1/schools/school/analytics/teacher/?period=90&class_id=class-a');
  assert.equal(nativeInsightsAnalyticsPath('foreign', assigned, href), null);
  assert.equal(nativeInsightsAnalyticsPath('school', institution, href), null, 'a retained institution object cannot read an assigned URL');
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, '/areas/insights?scope=assigned&scope=assigned'), null);
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, '/areas/insights?scope=assigned&student_id=child-b'), null);
});

test('family requests carry exact learner and omit retained staff class filters', () => {
  assert.equal(nativeInsightsAnalyticsPath('school', dependent, '/areas/insights/attendance?scope=dependent&student_id=child-b&class=class-a&period=30'), '/api/v1/schools/school/analytics/parent/?period=30&student_id=child-b');
  assert.equal(nativeInsightsAnalyticsPath('school', access('self', 'me'), '/areas/insights?scope=self&student_id=me'), '/api/v1/schools/school/analytics/student/?period=term&student_id=me');
  assert.equal(nativeInsightsAnalyticsPath('school', dependent, '/areas/insights?scope=dependent&student_id=child-a'), null);
  assert.equal(nativeInsightsAnalyticsPath('school', dependent, '/areas/insights/progress?scope=dependent&student_id=child-b'), null);
});

test('ambiguous class and period filters fail closed while one old class alias is canonicalized', () => {
  for (const search of ['period=30&period=90', 'class=class-a&class=class-b', 'class=class-a&class_id=class-b', 'compare=class&compare=subject']) {
    assert.equal(nativeInsightsFilters(`/areas/insights?scope=assigned&${search}`, assigned), null, search);
  }
  assert.equal(nativeInsightsFilters('/areas/insights?scope=assigned&class=class-a&class_id=class-a', assigned)?.classId, 'class-a');
  assert.equal(nativeInsightsFilters('/areas/insights?scope=assigned&period=unknown', assigned)?.period, 'term');
  assert.equal(nativeInsightsHref(assigned, 'results', '/areas/insights?scope=institution&insight_class=class-a&period=90'), '/areas/insights/results?scope=assigned&period=90&class=class-a');
  assert.equal(nativeInsightsFilters('/areas/insights/institution?scope=institution&class=class-a', institution)?.classId, undefined);
});

test('canonical topic classification keeps institution review distinct from analytics and unsupported paths', () => {
  for (const topic of ['attendance', 'results', 'progress', 'institution', 'registers']) assert.equal(nativeInsightsRoute(`/areas/insights/${topic}`).kind, 'analytics');
  for (const topic of ['review', 'recording', 'followups', 'learning-review', 'operations', 'finance']) {
    assert.equal(nativeInsightsRoute(`/areas/insights/${topic}`).kind, 'institution-review');
    assert.equal(nativeInsightsAnalyticsPath('school', institution, `/areas/insights/${topic}?scope=institution`), null);
    assert.throws(() => nativeInsightsHref(assigned, topic as 'review'));
  }
  assert.deepEqual(nativeInsightsRoute('/areas/insights/review/child-b?scope=institution'), { kind: 'institution-review', topic: 'review', studentId: 'child-b' });
  for (const href of ['https://outside.example/areas/insights', '/areas/insights/not-a-topic', '/areas/insights/attendance/child-b', '/areas/insights/finance/child-b', '/areas/insights/review/a%2Fb']) assert.equal(nativeInsightsRoute(href).kind, 'invalid', href);
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, '/areas/insights/registers?scope=assigned'), null);
});

test('context switches retain filters and clear exact old learner and institution-only topics', () => {
  const current = '/areas/insights/review/child-a?scope=institution&date=2026-10-28&insight_days=56&class=class-a&via=attendance';
  assert.equal(nativeInsightsContextHref(assigned, current), '/areas/insights?scope=assigned&class=class-a&date=2026-10-28&insight_days=56&via=attendance');
  assert.equal(nativeInsightsContextHref(dependent, '/areas/insights/attendance?scope=self&student_id=me&period=90&compare=class'), '/areas/insights/attendance?scope=dependent&student_id=child-b&period=90&compare=class');
  assert.equal(nativeInsightsContextHref(institution, current), '/areas/insights/review?scope=institution&class=class-a&date=2026-10-28&insight_days=56&via=attendance');
});

test('wire identity rejects another school, audience, learner, period or selected class', () => {
  const href = '/areas/insights?scope=institution', value = response();
  assert.equal(nativeInsightsResponseMatches(value, 'school', institution, href), true, 'the legacy API currently omits school_id');
  assert.equal(nativeInsightsResponseMatches({ ...value, school_id: 'school' }, 'school', institution, href), true);
  for (const bad of [{ ...value, school_id: 'other' }, { ...value, portal: 'teacher' }, { ...value, audience: 'teacher' }, { ...value, selected_student: { id: 'child-a', name: 'Child' } }, { ...value, range: { ...value.range, period: '90' } }, { ...value, selected_class_id: 'class-a' }, { ...value, generated_at: 'invalid' }]) assert.equal(nativeInsightsResponseMatches(bad, 'school', institution, href), false);
  const filteredHref = '/areas/insights?scope=assigned&class=class-a&period=30';
  const filtered = { ...response('teacher'), selected_class_id: 'class-a', range: { ...value.range, period: '30' } };
  assert.equal(nativeInsightsResponseMatches(filtered, 'school', assigned, filteredHref), true);
  assert.equal(nativeInsightsResponseMatches({ ...filtered, selected_class_id: 'class-b' }, 'school', assigned, filteredHref), false);
  assert.equal(nativeInsightsResponseMatches({ ...filtered, classes: [] }, 'school', assigned, filteredHref), false);
});

test('family wire must confirm exact learner and never includes institution-only aggregates', () => {
  const href = '/areas/insights?scope=dependent&student_id=child-b';
  const value = { ...response('parent'), student: { id: 'child-b' } };
  assert.equal(nativeInsightsResponseMatches(value, 'school', dependent, href), true);
  for (const bad of [{ ...value, student: null }, { ...value, student: { id: 'child-a' } }, { ...value, student: { id: 'child-b', school_id: 'foreign' } }, { ...value, selected_student: { id: 'child-a' } }, { ...value, institution: { classes: [] } }, { ...value, registers: { classes: [] } }]) assert.equal(nativeInsightsResponseMatches(bad, 'school', dependent, href), false);
});

function completeResponse(): AnalyticsOverview {
  const attendance = { present: 2, late: 1, half_day: 1, absent: 1, excused: 1, recorded: 6, denominator: 5, attended: 3.5, percentage: 70 };
  const assessment = { scored: 3, other: 1, average: 62.5, assessments: 2 };
  const registers = { expected: 5, submitted: 2, locked: 1, outstanding: 2, percentage: 60 };
  return { ...response(),
    attendance: { ...attendance,
      trend: [{ ...attendance, date: '2026-10-01', end: '2026-10-28' }],
      classes: [{ ...attendance, id: 'class-a', name: 'Class A' }],
      subjects: [{ id: 'subject-a', name: 'Subject A', held: 6, attended: 3.5, excused: 1, counted: 5, percentage: 70 }],
    },
    assessments: { overall: { ...assessment, distribution: [0, 0, 1, 1, 1] },
      subjects: [{ ...assessment, id: 'subject-a', name: 'Subject A' }],
      classes: [{ ...assessment, id: 'class-a', name: 'Class A' }], pipeline: [{ status: 'published', count: 2 }],
    },
    institution: { as_of: '2026-10-28', enrollment_as_of: '2026-10-28', students: 20, configured_classes: 2, populated_classes: 1, average_class_size: 20,
      teaching_staff: 3, non_teaching_staff: 2, students_per_teacher: 20 / 3, classes: [{ id: 'class-a', name: 'Class A', students: 20 }] },
    registers: { ...registers, unscheduled_classes: 0, classes: [{ ...registers, id: 'class-a', name: 'Class A', latest_unsubmitted: '2026-10-28' }] },
  };
}

test('complete analytics accepts fractional attendance and averages plus honest nullable ratios', () => {
  const value = completeResponse(), href = '/areas/insights?scope=institution';
  assert.equal(nativeInsightsResponseMatches(value, 'school', institution, href), true);
  value.attendance!.percentage = null;
  value.attendance!.trend[0]!.percentage = null;
  value.attendance!.classes[0]!.percentage = null;
  value.attendance!.subjects[0]!.percentage = null;
  value.assessments!.overall.average = null;
  value.assessments!.classes[0]!.average = null;
  value.assessments!.subjects[0]!.average = null;
  value.institution!.average_class_size = null;
  value.institution!.students_per_teacher = null;
  value.registers!.percentage = null;
  value.registers!.classes[0]!.percentage = null;
  value.registers!.classes[0]!.latest_unsubmitted = null;
  assert.equal(nativeInsightsResponseMatches(value, 'school', institution, href), true);
});

test('malformed analytics rows fail closed before native reducers, charts or date labels consume them', () => {
  const value = completeResponse(), href = '/areas/insights?scope=institution';
  const malformed = [
    { ...value, attendance: { ...value.attendance, trend: [null] } },
    { ...value, attendance: { ...value.attendance, classes: [null] } },
    { ...value, attendance: { ...value.attendance, subjects: [null] } },
    { ...value, attendance: { ...value.attendance, trend: [{ ...value.attendance!.trend[0], date: '2026-02-30' }] } },
    { ...value, attendance: { ...value.attendance, classes: [{ ...value.attendance!.classes[0], name: null }] } },
    { ...value, attendance: { ...value.attendance, subjects: [{ ...value.attendance!.subjects[0], counted: '5' }] } },
    { ...value, assessments: { ...value.assessments, pipeline: [null] } },
    { ...value, assessments: { ...value.assessments, pipeline: [{ status: null, count: 2 }] } },
    { ...value, assessments: { ...value.assessments, pipeline: [{ status: 'published', count: '2' }] } },
    { ...value, assessments: { ...value.assessments, subjects: [null] } },
    { ...value, assessments: { ...value.assessments, classes: [{ ...value.assessments!.classes[0], average: undefined }] } },
    { ...value, institution: { ...value.institution, classes: [null] } },
    { ...value, institution: { ...value.institution, classes: [{ ...value.institution!.classes[0], students: null }] } },
    { ...value, registers: { ...value.registers, classes: [null] } },
    { ...value, registers: { ...value.registers, classes: [{ ...value.registers!.classes[0], latest_unsubmitted: 'not-a-date' }] } },
  ];
  for (const bad of malformed) assert.equal(nativeInsightsResponseMatches(bad, 'school', institution, href), false);
});

test('nonnumeric, nonfinite or omitted analytics scalars cannot become confirmed metrics', () => {
  const value = completeResponse(), href = '/areas/insights?scope=institution';
  for (const badNumber of [undefined, null, '2', NaN, Infinity, -Infinity]) {
    const malformed = [
      { ...value, term: { ...value.term, attendance_threshold: badNumber } },
      { ...value, attendance: { ...value.attendance, attended: badNumber } },
      { ...value, attendance: { ...value.attendance, trend: [{ ...value.attendance!.trend[0], denominator: badNumber }] } },
      { ...value, assessments: { ...value.assessments, overall: { ...value.assessments!.overall, scored: badNumber } } },
      { ...value, assessments: { ...value.assessments, overall: { ...value.assessments!.overall, distribution: [0, 0, badNumber, 0, 0] } } },
      { ...value, institution: { ...value.institution, teaching_staff: badNumber } },
      { ...value, registers: { ...value.registers, submitted: badNumber } },
    ];
    for (const bad of malformed) assert.equal(nativeInsightsResponseMatches(bad, 'school', institution, href), false);
    if (badNumber !== null) {
      assert.equal(nativeInsightsResponseMatches({ ...value, assessments: { ...value.assessments, overall: { ...value.assessments!.overall, average: badNumber } } }, 'school', institution, href), false);
    }
  }
  for (const malformed of [
    { ...value, range: { ...value.range, capped: 'false' } },
    { ...value, term: { ...value.term, ends_on: '2026-02-30' } },
    { ...value, institution: { ...value.institution, as_of: 'invalid' } },
    { ...value, assessments: { ...value.assessments, overall: { ...value.assessments!.overall, distribution: [0, 0] } } },
    { ...value, attendance: undefined }, { ...value, assessments: undefined }, { ...value, institution: undefined }, { ...value, registers: undefined },
  ]) assert.equal(nativeInsightsResponseMatches(malformed, 'school', institution, href), false);
});

test('branch analytics keeps exact campus identity through topic links and drops it for other audiences', () => {
  const campusId = 'e6f0639c-bfce-4d6c-abd0-66384a38fdf1';
  const href = `/areas/insights?scope=institution&campus_id=${campusId}`;
  assert.equal(nativeInsightsAnalyticsPath('school', institution, href), `/api/v1/schools/school/analytics/principal/?period=term&campus_id=${campusId}`);
  assert.equal(nativeInsightsHref(institution, 'attendance', href), `/areas/insights/attendance?scope=institution&campus_id=${campusId}`);
  assert.equal(nativeInsightsContextHref(assigned, href), '/areas/insights?scope=assigned');
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, `/areas/insights?scope=assigned&campus_id=${campusId}`), null);
  assert.equal(nativeInsightsAnalyticsPath('school', institution, `${href}&campus_id=${campusId}`), null);
  assert.equal(nativeInsightsResponseMatches(response(), 'school', institution, href), false);
  assert.equal(nativeInsightsResponseMatches({ ...response(), campus_id: campusId }, 'school', institution, href), true);
});

test('campus dashboard paths and responses stay bound to one appointed campus', () => {
  const north = '10000000-0000-4000-8000-000000000001', south = '10000000-0000-4000-8000-000000000002';
  const campus = (id: string): WorkspaceAreaSurface => ({
    key: 'campus:' + id, label: 'Campus insights', href: '/areas/insights?scope=campus&campus_id=' + id,
    scopes: [{ kind: 'campus', id, label: 'Branch campus' }], capabilities: ['insights.campus.view'],
  });
  const current = manifest([campus(north), campus(south)]);
  const href = campus(north).href;
  const selected = resolveNativeInsightsAccess(current, href);
  const next = resolveNativeInsightsAccess(current, campus(south).href);
  assert.ok(selected && next);
  assert.equal(nativeInsightsAnalyticsPath('school', selected, href), '/api/v1/schools/school/analytics/campus/?period=term&campus_id=' + north);
  assert.equal(nativeInsightsAnalyticsPath('school', selected, campus(south).href), null);
  assert.equal(nativeInsightsAnalyticsPath('school', selected, href.replace('/insights?', '/insights/finance?')), null);
  assert.equal(resolveNativeInsightsAccess(current, href + '&campus_id=' + south), null);
  assert.equal(resolveNativeInsightsAccess(current, '/areas/insights?scope=campus'), null);
  assert.equal(resolveNativeInsightsAccess(manifest([campus(north), campus(north)]), href), null);
  assert.equal(nativeInsightsContextHref(next, href + '&class=class-a&period=30'), campus(south).href + '&period=30');
  const reply = { ...response('campus'), school_id: 'school', campus_id: north, campuses: [{ id: north, name: 'North' }] };
  assert.equal(nativeInsightsResponseMatches(reply, 'school', selected, href), true);
  for (const patch of [{ school_id: undefined }, { school_id: 'foreign' }, { campus_id: south }, { campuses: [{ id: south, name: 'South' }] },
    { campuses: [...reply.campuses, { id: south, name: 'South' }] }, { portal: 'principal' }]) {
    assert.equal(nativeInsightsResponseMatches({ ...reply, ...patch }, 'school', selected, href), false);
  }
});

test('exact teaching periods are retained for aggregate reports and revalidated against the response', () => {
  const id = '12345678-1234-4234-8234-123456789abc', campusId = '56781234-1234-4234-8234-123456789abc';
  const href = nativeInsightsHref(institution, 'attendance', '/areas/insights?period=30&teaching_period_id=' + id);
  assert.equal(nativeInsightsAnalyticsPath('school', institution, href), `/api/v1/schools/school/analytics/principal/?period=30&teaching_period_id=${id}`);
  assert.equal(nativeInsightsTeachingPeriodsPath('school', institution, href), '/api/v1/schools/school/analytics/principal/teaching-periods/');
  assert.equal(nativeInsightsAnalyticsPath('school', institution, href + '&teaching_period_id=' + id), null);
  assert.equal(nativeInsightsAnalyticsPath('school', assigned, '/areas/insights?teaching_period_id=' + id), '/api/v1/schools/school/analytics/teacher/?period=term&teaching_period_id=' + id);
  assert.ok(!nativeInsightsHref(institution, 'review', href).includes('teaching_period_id'));
  assert.ok(!nativeInsightsContextHref(dependent, href).includes('teaching_period_id'));
  assert.ok(campusComparisonHref(institution, campusId, '30', id)?.endsWith('teaching_period_id=' + id));
  const period = { id, name:'Semester 1', calendar_id:null, calendar_name:null, academic_year:'2026-27',
    starts_on:'2026-06-01', ends_on:'2026-12-31' };
  const choices = { school_id:'school', portal:'principal', campus_id:null, campuses:[], teaching_periods:[period] };
  assert.equal(nativeInsightsTeachingPeriodsMatch(choices, 'school', institution, href), true);
  assert.equal(nativeInsightsTeachingPeriodsMatch({ ...choices, teaching_periods:[period,period] }, 'school', institution, href), false);
  assert.equal(nativeInsightsTeachingPeriodsMatch({ ...choices, campus_id:campusId }, 'school', institution, href), false);
  const base = response();
  const exact = { ...base, school_id:'school', term:{ ...base.term, id }, range:{ ...base.range, period:'30' } };
  assert.equal(nativeInsightsResponseMatches(exact, 'school', institution, href), true);
  assert.equal(nativeInsightsResponseMatches({ ...exact, school_id:undefined }, 'school', institution, href), false);
  assert.equal(nativeInsightsResponseMatches({ ...exact, term:base.term }, 'school', institution, href), false);
});
