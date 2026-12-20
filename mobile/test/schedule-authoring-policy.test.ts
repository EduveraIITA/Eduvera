import assert from 'node:assert/strict';
import test from 'node:test';
import { NativePendingActionJournal, validateNativePendingAction, type NativePendingAction, type NativePendingScope } from '../src/lib/native-pending-action';
import { activityTeachingPeriodLabel, activityTeachingPeriods, scheduleActivityDateRange, scheduleActivityTimeRange, scheduleActivityReviewLocale, scheduleActivityInput, scheduleActivityLocation, scheduleActivityParticipants, scheduleActivityRecurrence, scheduleActivityRefreshPath, scheduleActivityRoot } from '../src/lib/schedule-planning-policy';
import { academicScheduleRead, academicScheduleRefreshPath, cleanSchedulePeriod, validateSchedulePeriods, verifyPreparedAcademicYear } from '../src/lib/schedule-academic-policy';
import { dayPlanOptions, dayPlanRead, dayPlanRefreshPath, cleanDayPeriod, validateDayPeriods } from '../src/lib/schedule-day-policy';
import type { ActivityCatalogue, ActivityPlanInput } from '../../packages/contracts/src/wire/features/activities/api';
import type { ScheduleScreen } from '../../packages/contracts/src/wire/features/schedule-planning/api';
import type { PlanOptions } from '../../packages/contracts/src/wire/features/day-plans/api';

const school = '10000000-0000-4000-8000-000000000001', source = '10000000-0000-4000-8000-000000000002', key = '10000000-0000-4000-8000-000000000003', term = '10000000-0000-4000-8000-000000000004', person = '10000000-0000-4000-8000-000000000005';
const scope: NativePendingScope = { schoolId: school, actorId: person, mode: 'live', namespaceId: null, origin: 'https://campus.example' };
const root = scheduleActivityRoot(school);
function record(endpoint: string, refreshPath: string, body: Record<string, unknown>, kind: string, sourceId = source, revision = 3, extras: Partial<NativePendingAction> = {}): NativePendingAction { return { version: 1, domain: 'schedule', scope, clientId: key, ownerHref: '/areas/timetable/planning?date=2026-10-29', endpoint, refreshPath, method: 'POST', phase: 'prepared', replayPolicy: 'same_request', createdAt: '2026-10-29T00:00:00Z', source: { kind, sourceId, revision }, payload: { kind: 'json', body: JSON.stringify({ idempotency_key: key, ...body }) }, ...extras }; }
const catalogue: ActivityCatalogue = { school_id: school, timezone: 'Asia/Kolkata', can_manage: true, people: [{ id: person, label: 'Person', affiliations: [] }], recorders: [{ id: person, label: 'Recorder' }], reviewers: [{ id: person, label: 'Reviewer' }], groups: [], spaces: [{ id: source, label: 'Hall' }], classes: [], terms: [], subjects: [], purposes: ['duty', 'teaching', 'other'] };
const input: ActivityPlanInput = { title: 'Duty', purpose: 'duty', description: '', timezone: 'Asia/Kolkata', starts_on: '2026-10-29', ends_on: '2026-10-29', recurrence: 'once', weekdays: [], starts_at: '09:00', ends_at: '10:00', end_day_offset: 0, space_id: null, person_ids: [person], group_ids: [], lead_person_id: null, recorder_person_id: null, reviewer_person_id: null, attendance_mode: 'none', class_section_id: null, term_id: null, subject_id: null, location_kind: 'unspecified', location_label: '', location_url: '' };
test('class activity terms stay in the selected academic calendar and year', () => {
  const period = { label: 'Semester I', academic_year: '2026-27', starts_on: '2026-07-01', ends_on: '2026-12-31' };
  const data = { ...catalogue, classes: [{id: source, label: 'Class 9 A', academic_year: '2026-27', calendar_id: key}],
    terms: [{...period, id: person, calendar_id: null}, {...period, id: term, calendar_id: key, calendar_name: 'Faculty calendar'}] };
  assert.deepEqual(activityTeachingPeriods(data, source).map(item => item.id), [term]);
  assert.equal(activityTeachingPeriodLabel(data.terms[1]!), 'Semester I · 2026-27 · Faculty calendar');
  const draft = {...input, purpose: 'teaching' as const, class_section_id: source, term_id: term};
  assert.equal(scheduleActivityInput(draft, data).term_id, term);
  assert.throws(() => scheduleActivityInput({...draft, term_id: person}, data), /class’s calendar/);
  assert.throws(() => scheduleActivityInput({...draft, starts_on: '2027-02-04', ends_on: '2027-02-04'}, data), /class’s calendar/);
});
test('activity summaries distinguish single, repeating, and open-ended dates', () => {
  assert.equal(scheduleActivityDateRange(input), '29 Oct 2026');
  assert.equal(scheduleActivityRecurrence(input), 'Once');
  const weekly: ActivityPlanInput = { ...input, recurrence: 'weekly', weekdays: [1, 3], ends_on: '2026-12-02' };
  assert.equal(scheduleActivityDateRange(weekly), '29 Oct 2026 – 2 Dec 2026');
  assert.equal(scheduleActivityRecurrence(weekly), 'Weekly · Mon, Wed');
  assert.equal(scheduleActivityDateRange({ ...weekly, ends_on: null }), 'From 29 Oct 2026');
  assert.equal(scheduleActivityRecurrence({ ...weekly, weekdays: [] }), 'Weekly · days unavailable');
  assert.equal(scheduleActivityRecurrence({ ...weekly, recurrence: 'unknown' as ActivityPlanInput['recurrence'] }), 'Repeat details unavailable');
  assert.equal(scheduleActivityRecurrence({ ...weekly, weekdays: [1, 8] }), 'Weekly · days unavailable');
});
test('activity location summary reports the actual kind and does not expose a joining URL', () => {
  const base = { location_kind: 'unspecified' as const, space_id: null, location_label: '', location_url: '' };
  assert.equal(scheduleActivityLocation(base, catalogue.spaces), 'Not specified');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'online', location_url: 'https://example.com/private-meeting' }, catalogue.spaces), 'Online · link provided');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'online', location_label: 'Video call', location_url: 'https://example.com/private-meeting' }, catalogue.spaces), 'Online · Video call · link provided');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'online' }, catalogue.spaces), 'Online · details unavailable');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'off_site', location_label: 'City library' }, catalogue.spaces), 'Off site · City library');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'off_site' }, catalogue.spaces), 'Off site · details unavailable');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'on_campus', space_id: source }, catalogue.spaces), 'Hall');
  assert.equal(scheduleActivityLocation({ ...base, space_id: source }, catalogue.spaces), 'Hall');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'on_campus', space_id: term }, catalogue.spaces), 'Campus place unavailable');
  assert.equal(scheduleActivityLocation({ ...base, location_kind: 'on_campus' }, catalogue.spaces), 'Campus place not selected');
});
test('a hybrid workshop retains its room, joining link and reviewed clock in the existing draft', () => {
  const location_url = 'https://meet.example.test/workshop';
  const draft = { ...input, title: 'Portfolio workshop', purpose: 'other' as const,
    location_kind: 'on_campus' as const, space_id: source, location_url, timezone: 'Australia/Perth' };
  const body = scheduleActivityInput(draft, catalogue);
  assert.equal(body.space_id, source);
  assert.equal(body.location_url, location_url);
  assert.equal(body.timezone, 'Australia/Perth');
  assert.equal(scheduleActivityLocation(body, catalogue.spaces), 'Hybrid · Hall · link provided');
  assert.throws(() => scheduleActivityInput({ ...draft, space_id: null }, catalogue), /Choose a place/);
  assert.throws(() => scheduleActivityInput({ ...draft, location_url: 'https://user:secret@meet.example.test' }, catalogue), /embedded credentials/);
});
test('publication review describes each participant source without inventing or omitting a class', () => {
  const base = { ...input, person_ids: [], group_ids: [], lab_batch_name: null };
  const classes = [{ id: source, label: 'Grade 9 A' }];
  assert.equal(scheduleActivityParticipants(base, classes), 'None selected');
  assert.equal(scheduleActivityParticipants({ ...base, class_section_id: source, person_ids: [person], group_ids: [term] }, classes), 'Grade 9 A · 1 person · 1 group');
  assert.equal(scheduleActivityParticipants({ ...base, class_section_id: source }, []), 'Selected class or batch unavailable');
  assert.equal(scheduleActivityParticipants({ ...base, offering_id: source }, classes), 'Enrolled learners');
  assert.equal(scheduleActivityParticipants({ ...base, offering_id: source, lab_batch_id: term, lab_batch_name: 'Lab A' }, classes), 'Enrolled learners in Lab A');
});
test('real shared journal permits strict activity payload and rejects another school, source or endpoint', () => {
  const draft = record(root + '/plans', root + '/catalogue', input as unknown as Record<string, unknown>, 'activity_plan', school, 0);
  assert.equal(validateNativePendingAction(draft, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...draft, endpoint: root + '/registers/source/marks' }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...draft, endpoint: scheduleActivityRoot(source) + '/plans' }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...draft, source: { kind: 'activity_plan', sourceId: source, revision: 0 } }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...draft, payload: { kind: 'json', body: JSON.stringify({ ...input, school_id: school, idempotency_key: key }) } }, scope, 'schedule'), false);
});
test('activity mutation methods, exact revision, initial and accepted read identities are bound', () => {
  const edit = record(`${root}/plans/${source}`, `${root}/plans/${source}`, { ...input, expected_revision: 3 }, 'activity_plan', source, 3, { method: 'PUT' });
  assert.equal(validateNativePendingAction(edit, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...edit, method: 'POST' }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...edit, source: { kind: 'activity_plan', sourceId: source, revision: 4 } }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...edit, refreshPath: `${root}/plans/${person}` }, scope, 'schedule'), false);
  const replacement = record(`${root}/plans/${source}/revise`, `${root}/plans/${source}`, { expected_revision: 3, starts_on: '2026-10-30', reason: 'Changed duty' }, 'activity_plan');
  assert.equal(validateNativePendingAction(replacement, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...replacement, phase: 'accepted', refreshPath: `${root}/plans/${key}` }, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...replacement, phase: 'accepted' }, scope, 'schedule'), false);
});
test('activity receipt validates key-derived creation/replacement ID, state and next revision', () => {
  const creation = record(root + '/plans', root + '/catalogue', { ...input }, 'activity_plan', school, 0), created = { ...input, id: key, school_id: school, revision: 1, state: 'draft', source: 'activity' };
  assert.equal(scheduleActivityRefreshPath(created, creation), `${root}/plans/${key}`);
  assert.throws(() => scheduleActivityRefreshPath({ ...created, id: source }, creation));
  assert.throws(() => scheduleActivityRefreshPath({ ...created, school_id: source }, creation));
  const published = record(`${root}/plans/${source}/publish`, `${root}/plans/${source}`, { expected_revision: 3 }, 'activity_plan');
  assert.equal(scheduleActivityRefreshPath({ ...created, id: source, revision: 4, state: 'published' }, published), `${root}/plans/${source}`);
  assert.throws(() => scheduleActivityRefreshPath({ ...created, id: source, revision: 5, state: 'published' }, published));
  const discard = record(`${root}/plans/${source}/discard`, `${root}/plans/${source}`, { expected_revision: 3 }, 'activity_plan');
  assert.equal(validateNativePendingAction(discard, scope, 'schedule'), true);
  assert.equal(scheduleActivityRefreshPath({ ...created, id: source, revision: 4, state: 'discarded' }, discard), `${root}/plans/${source}`);
});
test('activity validation retains overnight and canonical context without inventing attendance authority', () => {
  assert.equal(scheduleActivityInput({ ...input, starts_at: '22:00', ends_at: '06:00', end_day_offset: 1 }, catalogue).end_day_offset, 1);
  assert.throws(() => scheduleActivityInput({ ...input, starts_at: '22:00', ends_at: '06:00' }, catalogue));
  assert.throws(() => scheduleActivityInput({ ...input, attendance_mode: 'roll_call' }, catalogue));
  assert.throws(() => scheduleActivityInput({ ...input, person_ids: [term] }, catalogue));
  assert.throws(() => scheduleActivityInput({ ...input, location_kind: 'online', location_url: 'javascript:alert(1)' }, catalogue));
  assert.throws(() => scheduleActivityInput(input, { ...catalogue, can_manage: false }));
  assert.deepEqual(scheduleActivityInput(input, catalogue).person_ids, [person]);
});
test('academic shared gate binds school body, term and exact saved version', () => {
  const draft = record('/api/v1/schedule-planning/drafts', academicScheduleRead(term), { school_id: school, term_id: term, class_section_id: source, starts_on: '2026-11-01', ends_on: '2026-11-30' }, 'academic_schedule', school, 0);
  assert.equal(validateNativePendingAction(draft, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...draft, refreshPath: academicScheduleRead(person) }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...draft, payload: { kind: 'json', body: JSON.stringify({ school_id: source, idempotency_key: key, term_id: term, class_section_id: source }) } }, scope, 'schedule'), false);
  const save = record(`/api/v1/schedule-planning/${source}/save`, academicScheduleRead(term, source), { school_id: school, expected_revision: 3, periods: [] }, 'academic_schedule');
  assert.equal(validateNativePendingAction(save, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...save, refreshPath: academicScheduleRead(term, person) }, scope, 'schedule'), false);
  assert.equal(academicScheduleRefreshPath({ id: source, revision: 4 }, save), academicScheduleRead(term, source));
  assert.throws(() => academicScheduleRefreshPath({ id: person, revision: 4 }, save));
});
test('legacy setting actions are inspect-only and bound to exact technical context', () => {
  const body = { term_id: term, class_section_id: source, subject_id: person, target_minutes: 100, expected_revision: 3, reason: 'Curriculum reviewed' }, target = record('/api/v1/principal/timetable/targets/', academicScheduleRead(term), {}, 'curriculum_target', source, 3, { replayPolicy: 'inspect_only', payload: { kind: 'json', body: JSON.stringify(body) } });
  assert.equal(validateNativePendingAction(target, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...target, replayPolicy: 'same_request' }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...target, refreshPath: academicScheduleRead(person) }, scope, 'schedule'), false);
});
test('year preparation resumes only the reviewed calendar, year and ordered timetable sources', () => {
  const endpoint = '/api/v1/schedule-planning/years';
  const first = { name:'First', starts_on:'2028-03-01', ends_on:'2028-05-31' };
  const second = { name:'Second', starts_on:'2028-06-01', ends_on:'2028-10-01' };
  const body = {school_id:school, academic_year:'2028', source_year:'2027', terms:[second, {...first, source_term_id:person}]};
  const named = record(endpoint,academicScheduleRead(),{...body,calendar_id:source},'academic_year',school,0);
  const legacy = record(endpoint,academicScheduleRead(),{...body,terms:[first,second]},'academic_year',school,0);
  assert.equal(validateNativePendingAction(named,scope,'schedule'),true);
  assert.equal(validateNativePendingAction(legacy,scope,'schedule'),true);
  assert.equal(validateNativePendingAction(record(endpoint,academicScheduleRead(),body,'academic_year',school,0),scope,'schedule'),false);
  const retained = { term_id:term, term_ids:[term,key] };
  const exact = {...retained,calendar_id:source, academic_year:'2028',source_term_ids:[person,null]};
  assert.equal(academicScheduleRefreshPath(exact,named),academicScheduleRead(term));
  assert.equal(academicScheduleRefreshPath(retained,legacy),academicScheduleRead(term));
  assert.throws(() => academicScheduleRefreshPath(retained,named),/reviewed calendar/);
  assert.throws(() => academicScheduleRefreshPath({...exact,calendar_id:key},named),/reviewed calendar/);
  assert.throws(() => academicScheduleRefreshPath({...exact,academic_year:'2029'},named),/reviewed calendar/);
  assert.throws(() => academicScheduleRefreshPath({...exact,source_term_ids:[null,person]},named),/reviewed calendar/);
  assert.throws(() => academicScheduleRefreshPath({...exact,term_ids:[term,term]},named),/reviewed terms/);
  const period = { ...first, id:term, calendar_id:source, academic_year:'2028' } as ScheduleScreen['terms'][number];
  verifyPreparedAcademicYear({selected_term_id:term,terms:[period]} as ScheduleScreen,named);
  assert.throws(() => verifyPreparedAcademicYear({selected_term_id:term,terms:[{...period,calendar_id:key}]} as ScheduleScreen,named),/saved teaching period/);
});
test('Daily Plan shared gate and receipts retain exact school, class date and plan ID', () => {
  const start = record('/api/v1/day-plans', dayPlanOptions(school, '2026-10-29'), { school_id: school, class_section_id: source, date: '2026-10-29' }, 'day_plan', school, 0);
  assert.equal(validateNativePendingAction(start, scope, 'schedule'), true);
  assert.equal(validateNativePendingAction({ ...start, refreshPath: dayPlanOptions(source, '2026-10-29') }, scope, 'schedule'), false);
  assert.equal(validateNativePendingAction({ ...start, refreshPath: dayPlanOptions(school, '2026-10-30') }, scope, 'schedule'), false);
  assert.equal(dayPlanRefreshPath({ id: source, revision: 2 }, start), dayPlanRead(school, source));
  const publish = record(`/api/v1/day-plans/${source}/publish`, dayPlanRead(school, source), { school_id: school, expected_revision: 3 }, 'day_plan');
  assert.equal(validateNativePendingAction(publish, scope, 'schedule'), true);
  assert.equal(dayPlanRefreshPath({ id: source, revision: 4, version: 2 }, publish), dayPlanRead(school, source));
  assert.throws(() => dayPlanRefreshPath({ id: person, revision: 4, version: 2 }, publish));
  assert.throws(() => dayPlanRefreshPath({ id: source, revision: 4 }, publish));
});
test('period serialization preserves canonical places and planned materials without API-only metadata', () => {
  const period = { id: source, weekday: 7, period_number: 1, starts_at: '09:00:00', ends_at: '10:00:00', subject_id: null, teacher_user_id: person, title: 'Teaching', slot_type: 'class' as const, room: 'Room' };
  const academic = { teachers: [{ id: person, name: 'Teacher' }], subjects: [] } as unknown as ScheduleScreen;
  assert.deepEqual(validateSchedulePeriods([period], academic), [cleanSchedulePeriod(period)]);
  assert.throws(() => validateSchedulePeriods([period, { ...period, id: key }], academic));
  const daily = { ...period, space_id: term, cancelled: false, materials: ['Book'] }, options = { teachers: [{ id: person, name: 'Teacher' }], subjects: [] } as unknown as PlanOptions;
  const clean = cleanDayPeriod(daily); assert.equal(clean.space_id, term); assert.deepEqual(clean.materials, ['Book']); assert.equal('id' in clean, false); assert.deepEqual(validateDayPeriods([daily], options), [clean]);
  assert.equal('teacher_person_id' in clean, false);
  const current = { ...options, offline_teachers: [{ id: source, name: 'Offline Teacher', retained_only: false }] };
  const offline = { ...daily, teacher_user_id: null, teacher_person_id: source };
  assert.equal(validateDayPeriods([offline], current)[0]?.teacher_person_id, source);
  assert.equal(validateDayPeriods([{ ...offline, teacher_person_id: null }], current)[0]?.teacher_person_id, null);
  assert.throws(() => validateDayPeriods([offline], options));
  assert.throws(() => validateDayPeriods([{ ...offline, teacher_user_id: person }], current));
  assert.throws(() => validateDayPeriods([{ ...offline, slot_type: 'activity' }], current));
});
test('academic and Daily Plan accepted-source recovery survives restart without duplicate creation', async () => {
  const scenarios = [
    { action: record('/api/v1/schedule-planning/drafts', academicScheduleRead(term), { school_id: school, term_id: term, class_section_id: source, starts_on: '2026-11-01', ends_on: '2026-11-30' }, 'academic_schedule', school, 0), receipt: { id: source, revision: 1 }, resolve: academicScheduleRefreshPath, expected: academicScheduleRead(term, source) },
    { action: record('/api/v1/day-plans', dayPlanOptions(school, '2026-10-29'), { school_id: school, class_section_id: source, date: '2026-10-29' }, 'day_plan', school, 0), receipt: { id: source, revision: 1 }, resolve: dayPlanRefreshPath, expected: dayPlanRead(school, source) },
    { action: record(root + '/plans', root + '/catalogue', { ...input }, 'activity_plan', school, 0), receipt: { ...input, id: key, school_id: school, state: 'draft', revision: 1, source: 'activity' }, resolve: scheduleActivityRefreshPath, expected: `${root}/plans/${key}` },
  ];
  for (const scenario of scenarios) {
    let raw: string | null = null, sends = 0;
    const storage = { read: async () => raw, write: async (value: string) => { raw = value; }, clear: async () => { raw = null; } }, context = { ownerHref: scenario.action.ownerHref, refreshPath: scenario.action.refreshPath, assertActive() {}, resolveRefreshPath: scenario.resolve };
    const original = new NativePendingActionJournal({ scope, domain: 'schedule', storage, randomId: () => key, send: async () => { sends++; return scenario.receipt; }, read: async () => { throw new Error('Accepted source temporarily unavailable'); } });
    await original.hydrate(); assert.equal(await original.run({ endpoint: scenario.action.endpoint, body: JSON.parse(scenario.action.payload.kind === 'json' ? scenario.action.payload.body : '{}'), source: scenario.action.source, serverKey: 'idempotency_key' }, context), false);
    assert.equal(JSON.parse(raw!).phase, 'accepted'); assert.equal(JSON.parse(raw!).refreshPath, scenario.expected);
    const resumed = new NativePendingActionJournal({ scope, domain: 'schedule', storage, randomId: () => person, send: async () => { sends++; throw new Error('Duplicate creation forbidden'); }, read: async action => { assert.equal(action.refreshPath, scenario.expected); return scenario.receipt; } });
    await resumed.hydrate(); assert.equal(await resumed.recover(context), true); assert.equal(sends, 1); assert.equal(raw, null);
  }
});
test('legacy closure receipt validates exactly returned native rows without inventing school_id fields', () => {
  const body = { term_id: term, starts_on: '2026-11-01', ends_on: '2026-11-02', kind: 'local_holiday', label: 'Campus holiday', reason: 'Published closure' }, action = record('/api/v1/principal/calendar/closures/', academicScheduleRead(term), {}, 'school_closure', school, 0, { replayPolicy: 'inspect_only', payload: { kind: 'json', body: JSON.stringify(body) } });
  const response = { created: true, results: [{ id: source, date: '2026-11-01', revision: 1, kind: body.kind, label: body.label, reason: body.reason }, { id: person, date: '2026-11-02', revision: 1, kind: body.kind, label: body.label, reason: body.reason }] };
  assert.equal(academicScheduleRefreshPath(response, action), academicScheduleRead(term));
  assert.throws(() => academicScheduleRefreshPath({ ...response, results: response.results.slice(0, 1) }, action));
});


test('activity review uses place, programme and institution formats without changing the wall clock', () => {
  const input = {
    starts_at: '23:30', ends_at: '00:15', end_day_offset: 1 as const, timezone: 'Asia/Kathmandu',
    space_id: 'room', offering_id: 'course',
  };
  const catalogue = {
    institution_locale: 'en-GB',
    spaces: [{ id: 'room', label: 'Study room', format_locale: 'en-US' }],
    offerings: [{ id: 'course', academic_context: { programme_format_locale: 'en-AU' } }],
  } as ActivityCatalogue;
  assert.equal(scheduleActivityReviewLocale(input, catalogue), 'en-US');
  assert.equal(scheduleActivityReviewLocale({ ...input, space_id: null }, catalogue), 'en-AU');
  assert.equal(scheduleActivityReviewLocale({ space_id: null, offering_id: null }, catalogue), 'en-GB');
  assert.match(scheduleActivityTimeRange(input, 'en-US'), /^11:30\s*PM – 12:15\s*AM next day · Asia\/Kathmandu$/);
  assert.match(scheduleActivityTimeRange(input, 'en-GB'), /^23:30 – 0{1,2}:15 next day · Asia\/Kathmandu$/);
});
