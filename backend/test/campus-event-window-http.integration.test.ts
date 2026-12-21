import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CampusEventAttendanceWindow } from '../../packages/contracts/src/wire/features/campusEventAttendanceWindow.js';
import type { CampusEventObservationWindow } from '../../packages/contracts/src/wire/features/campusEventObservationWindow.js';
import { workspaceEventFacts,nextEventTransition,visibleEventSessions,type WorkspaceEventFacts } from '../src/campus-events/workspace-event-projection.js';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();

describe.runIf(enabled)('Campus event attendance windows through authenticated HTTP', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('applies the exact appointment, event location and saved window to permission and Work', async () => {
    const password = `Fictional-event-window-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    await db.updateTable('institution_campuses').set({ timezone: 'Pacific/Honolulu' }).where('id', '=', f.south.id).execute();
    const institution = await db.selectFrom('schools').select('timezone').where('id', '=', f.schoolId).executeTakeFirstOrThrow();
    const owner = app.session(), appointee = app.session(), recorder = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await appointee.login(f.otherTeacher.username, password, f.schoolId);
    await recorder.login(f.teacher.username, password, f.schoolId);
    const roles = `/api/v1/schools/${f.schoolId}/staff`;
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const permission = 'events.campus.attendance_window.manage';
    const role = await owner.json<{ id: string }>(roles + '/access-roles/', 'POST', {
      name: 'Branch event hours', context_kind: 'campus', permissions: [permission],
    });
    const appointment = await owner.json<{ id: string }>(roles + '/role-assignments/', 'POST', {
      role_id: role.id, staff_profile_id: profile.id, scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date,
    });
    const path = `/api/v1/operating-rules/${f.schoolId}/campuses/${f.south.id}/event-attendance`;
    const start = await appointee.json<CampusEventAttendanceWindow>(path);
    expect(start).toMatchObject({ revision: 0, override: null, campus_id: f.south.id,
      institution_default: { event_entry_hours_before: 2, event_staff_hours_after: 24 } });
    expect(await appointee.json(`/api/v1/schools/${f.schoolId}/campus-policy-access`)).toMatchObject({
      campuses: [{ id: f.south.id, event_attendance_window: true, qr_check_in: false, term_windows: false }],
    });
    const policyAccess = `/api/v1/schools/${f.schoolId}/campus-policy-access`;
    type CampusAccess = { campuses: Array<{ id: string; event_observation_window?: boolean }> };
    expect((await owner.json<CampusAccess>(policyAccess)).campuses).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: f.north.id, event_observation_window: true }),
      expect.objectContaining({ id: f.south.id, event_observation_window: true }),
    ]));
    expect((await appointee.json<CampusAccess>(policyAccess)).campuses[0]).not.toHaveProperty('event_observation_window', true);
    const workspace = await appointee.json<{ areas: Array<{ key: string; surfaces: Array<{ key: string }> }> }>('/api/v1/workspace/');
    expect(workspace.areas.find(area => area.key === 'timetable')?.surfaces).toContainEqual(expect.objectContaining({ key: 'campus-rules' }));
    expect((await appointee.request(path.replace(f.south.id, f.north.id))).status).toBe(403);
    expect((await recorder.request(path)).status).toBe(403);

    const starts = Date.now() + 75 * 60_000, end = starts + 3 * 3_600_000;
    const iso = (time: number) => new Date(time).toISOString();
    const eventRoot = '/api/v1/campus-events';
    const session = (title: string, index: number, location: Record<string, unknown>) => ({
      title, session_type: 'activity', venue: '', starts_at: iso(starts + index * 1_800_000),
      ends_at: iso(starts + (index + 1) * 1_800_000), attendance_mode: 'check_in',
      participant_student_ids: [], ...location,
    });
    type Event = { id: string; revision: number; time_zone: string | null; place_label: string | null; sessions: Array<{ id: string; revision: number; time_zone: string | null; place_label: string | null }>; permissions: { can_take_attendance: boolean } };
    const eventInput = {
      school_id: f.schoolId, idempotency_key: randomUUID(), event_type: 'workshop', title: 'Branch window workshop',
      space_id: f.south.room, reviewed_time_zone: 'Pacific/Honolulu', subject_id: null, description: '', venue: '', starts_at: iso(starts),
      ends_at: iso(end), audience: { mode: 'students', class_section_ids: [], student_ids: [f.learner.id] },
      participation_requirement: 'mandatory', requires_rsvp: false, requires_guardian_consent: false,
      payment_required: false, payment_amount_paise: null, payment_due_on: null, payment_currency: 'INR',
      sessions: [session('Inherits South venue', 0, { use_event_space: true, reviewed_time_zone: 'Pacific/Honolulu' }),
        session('Explicit North venue', 1, { space_id: f.north.room, reviewed_time_zone: 'UTC' }), session('No saved venue', 2, { use_event_space: false, reviewed_time_zone: institution.timezone })],
      checklist: [], staff: [{ user_id: f.teacher.id, role: 'attendance_taker' }],
    };
    const catalogue = await owner.json<{ time_zone: string; places: Array<{ id: string; time_zone: string }> }>(eventRoot + `/catalog?school_id=${f.schoolId}`);
    expect(catalogue.time_zone).toBe(institution.timezone);
    expect(catalogue.places).toContainEqual(expect.objectContaining({ id: f.south.room, time_zone: 'Pacific/Honolulu' }));
    expect((await owner.request(eventRoot, 'POST', { ...eventInput, idempotency_key: randomUUID(), reviewed_time_zone: 'Asia/Kathmandu' })).status).toBe(400);
    expect((await owner.request(eventRoot, 'POST', { ...eventInput, idempotency_key: randomUUID(),
      sessions: eventInput.sessions.map((item,index) => index === 1 ? { ...item, reviewed_time_zone: 'Pacific/Honolulu' } : item) })).status).toBe(400);
    const draft = await owner.json<Event>(eventRoot, 'POST', eventInput);
    expect(draft).toMatchObject({ time_zone: 'Pacific/Honolulu', place_label: 'South Campus · Room 101',
      sessions: [{ time_zone:'Pacific/Honolulu',place_label:'South Campus · Room 101' },
        { time_zone:'UTC',place_label:'North Campus · Room 101' }, { time_zone:institution.timezone,place_label:null }] });

    const eventPath = eventRoot + '/' + draft.id;
    await db.updateTable('institution_campuses').set({ timezone: 'Asia/Kathmandu' }).where('id', '=', f.south.id).execute();
    expect((await owner.request(eventPath + '/publish', 'POST', {
      school_id: f.schoolId, expected_revision: draft.revision, idempotency_key: randomUUID(),
    })).status).toBe(400);
    await db.updateTable('institution_campuses').set({ timezone: 'Pacific/Honolulu' }).where('id', '=', f.south.id).execute();
    const published = await owner.json<Event>(eventPath + '/publish', 'POST', {
      school_id: f.schoolId, expected_revision: draft.revision, idempotency_key: randomUUID(),
    });
    const localBinding = (await sql<{ matches: boolean }>`SELECT
      binding.starts_on=campus_permission_date(staff.school_id,staff.assigned_at) AS matches
      FROM campus_event_staff staff JOIN staff_role_bindings binding ON binding.school_id=staff.school_id
        AND binding.user_id=staff.user_id AND binding.scope_id=staff.event_id AND binding.context_kind='event'
      WHERE staff.event_id=${published.id}::uuid AND staff.user_id=${f.teacher.id}::uuid`.execute(db)).rows[0];
    expect(localBinding?.matches).toBe(true);
    const [south, north, unknown] = published.sessions;
    const roster = (id: string) => recorder.json<{ permissions: { can_take_attendance: boolean }; observation_policy: unknown }>(
      `${eventPath}/sessions/${id}/roster?school_id=${f.schoolId}`);
    expect((await roster(south!.id)).permissions.can_take_attendance).toBe(true);

    const body = { request_id: randomUUID(), expected_revision: 0, expected_institution_revision: start.institution_revision,
      override: { event_entry_hours_before: 0, event_staff_hours_after: 1 } };
    expect((await recorder.request(path, 'PUT', body)).status).toBe(403);
    expect((await appointee.request(path, 'PUT', { ...body, override: { ...body.override, event_staff_hours_after: 721 } })).status).toBe(400);
    const receipt = await appointee.json(path, 'PUT', body);
    expect(receipt).toMatchObject({ revision: 1, request_id: body.request_id, override: body.override });
    expect(await appointee.json(path, 'PUT', body)).toEqual(receipt);
    expect((await appointee.request(path, 'PUT', { ...body, override: null })).status).toBe(409);
    expect((await appointee.request(path, 'PUT', { ...body, request_id: randomUUID() })).status).toBe(412);
    expect((await roster(south!.id)).permissions).toMatchObject({ can_take_attendance: false, attendance_disabled_reason: 'attendance_window_not_open' });
    expect((await roster(north!.id)).permissions.can_take_attendance).toBe(true);
    expect((await roster(unknown!.id)).permissions.can_take_attendance).toBe(false);
    expect((await recorder.request(`${eventPath}/sessions/${south!.id}/attendance`, 'POST', {
      school_id: f.schoolId, expected_revision: south!.revision, idempotency_key: randomUUID(),
      records: [{ student_id: f.learner.id, status: 'excused', note: 'Synthetic note', observed_at: null }],
    })).status).toBe(403);
    expect((await appointee.request(`${eventPath}/sessions/${south!.id}/roster?school_id=${f.schoolId}`)).status).toBe(403);
    const work = await recorder.json<{ work: { items: Array<{ href: string }> } }>('/api/v1/workspace/');
    expect(work.work.items.some(item => item.href.includes(south!.id))).toBe(false);
    expect(work.work.items.some(item => item.href.includes(north!.id))).toBe(true);
    const readFacts=async(at:Date,userId=f.teacher.id) => (await sql<{facts:WorkspaceEventFacts}>`
      SELECT ${workspaceEventFacts(f.schoolId,userId,at,true,false,f.south.id)} AS facts
    `.execute(db)).rows[0]!.facts;
    const before=new Date(starts-1),opens=new Date(starts),ends=new Date(starts+30*60_000),expires=new Date(ends.getTime()+3_600_000+1);
    const oneSession=(facts:WorkspaceEventFacts)=>({...facts,teacher:{duties:[],sessions:facts.teacher.sessions.filter(item=>item.id===south!.id)}});
    const hidden=oneSession(await readFacts(before));
    expect(visibleEventSessions(hidden.teacher.sessions,'teacher',before)).toEqual([]);
    expect(nextEventTransition(hidden,before)).toBe(opens.toISOString());
    const open=oneSession(await readFacts(opens));
    expect(visibleEventSessions(open.teacher.sessions,'teacher',opens)).toHaveLength(1);
    expect(nextEventTransition(open,opens)).toBe(ends.toISOString());
    const ended=oneSession(await readFacts(ends));
    expect(visibleEventSessions(ended.teacher.sessions,'teacher',ends)[0]).toMatchObject({status_label:'Attendance incomplete',urgent:true});
    expect(nextEventTransition(ended,ends)).toBe(expires.toISOString());
    expect(oneSession(await readFacts(expires)).teacher.sessions).toEqual([]);
    expect(oneSession(await readFacts(opens,f.otherTeacher.id)).teacher.sessions).toEqual([]);

    await appointee.json(path, 'PUT', { ...body, request_id: randomUUID(), expected_revision: 1, override: null });
    expect((await roster(south!.id)).permissions.can_take_attendance).toBe(true);
    const unlocatedWindow = { starts_at: iso(starts - 60 * 60_000), ends_at: iso(starts - 30 * 60_000) };
    const unlocatedDraft = await owner.json<Event>(eventRoot, 'POST', {
      ...eventInput, ...unlocatedWindow, idempotency_key: randomUUID(), title: 'Unlocated workshop', space_id: null, reviewed_time_zone: institution.timezone,
      sessions: [session('No linked campus', 0, { use_event_space: false, ...unlocatedWindow })],
    });
    const unlocated = await owner.json<Event>(eventRoot + '/' + unlocatedDraft.id + '/publish', 'POST', {
      school_id: f.schoolId, expected_revision: unlocatedDraft.revision, idempotency_key: randomUUID(),
    });
    const unlocatedId = unlocated.sessions[0]!.id;
    const queue = async (client: typeof recorder, campusId?: string) => (await client.json<{ work: { items: Array<{
      id: string; subject_label?: string; href: string;
    }> } }>('/api/v1/workspace/' + (campusId ? `?campus_id=${campusId}` : ''))).work.items
      .filter(item => item.id.startsWith('domain:event_session_register:'))
      .map(item => ({ ...item, sessionId: item.id.slice('domain:event_session_register:'.length) }));
    const allRegisters = await queue(recorder);
    expect(allRegisters.map(item => item.sessionId)).toEqual(expect.arrayContaining([south!.id, north!.id, unlocatedId]));
    const northRegisters = await queue(recorder, f.north.id);
    const southRegisters = await queue(recorder, f.south.id);
    expect(northRegisters.map(item => item.sessionId).sort()).toEqual([north!.id, unlocatedId].sort());
    expect(southRegisters.map(item => item.sessionId).sort()).toEqual([south!.id, unlocatedId].sort());
    expect(northRegisters.find(item => item.sessionId === north!.id)).toMatchObject({ subject_label: 'North Campus › Room 101' });
    expect(southRegisters.find(item => item.sessionId === south!.id)).toMatchObject({ subject_label: 'South Campus › Room 101' });
    expect(northRegisters.find(item => item.sessionId === north!.id)?.href).toBe(allRegisters.find(item => item.sessionId === north!.id)?.href);
    expect(await queue(appointee, f.south.id)).toEqual([]);
    expect((await recorder.request(`${eventPath}/sessions/${south!.id}/roster?school_id=${f.schoolId}`)).status).toBe(200);
    const observationPath = path.replace('event-attendance', 'event-observation');
    const observation = await owner.json<CampusEventObservationWindow>(observationPath);
    expect(observation).toMatchObject({ revision: 0, override: null, institution_default: { observation_hours_before: 2, observation_hours_after: 4 } });
    const observedRule = { request_id: randomUUID(), expected_revision: 0, expected_institution_revision: observation.institution_revision,
      override: { observation_hours_before: 0, observation_hours_after: 1 } };
    expect((await appointee.request(observationPath)).status).toBe(403);
    expect((await appointee.request(observationPath, 'PUT', observedRule)).status).toBe(403);
    expect((await owner.request(observationPath, 'PUT', observedRule, false)).status).toBe(403);
    expect((await owner.request(observationPath, 'PUT', { ...observedRule, override: { ...observedRule.override, observation_hours_after: 169 } })).status).toBe(400);
    const observedReceipt = await owner.json(observationPath, 'PUT', observedRule);
    expect(await owner.json(observationPath, 'PUT', observedRule)).toEqual(observedReceipt);
    expect((await owner.request(observationPath.replace(f.south.id, f.north.id), 'PUT', observedRule)).status).toBe(409);
    expect((await owner.request(observationPath, 'PUT', { ...observedRule, request_id: randomUUID() })).status).toBe(412);
    expect((await roster(south!.id))).toMatchObject({ permissions: { can_take_attendance: true },
      time_zone: 'Pacific/Honolulu', observation_policy: { campus_id: f.south.id, campus_revision: 1, observation_hours_before: 0 } });
    expect((await roster(north!.id)).observation_policy).toMatchObject({ campus_id: f.north.id, campus_revision: null, observation_hours_before: 2 });
    expect((await roster(unknown!.id)).observation_policy).toMatchObject({ campus_id: null, campus_revision: null, observation_hours_before: 2 });
    const change = { school_id: f.schoolId, expected_revision: south!.revision, idempotency_key: randomUUID(),
      records: [{ student_id: f.learner.id, status: 'present', note: '', observed_at: iso(starts - 105 * 60_000) }] };
    const southAction = `${eventPath}/sessions/${south!.id}/attendance`;
    const refusal = await recorder.request(southAction, 'POST', change);
    expect(refusal.status).toBe(400);
    expect(await refusal.text()).toContain('campus window');
    await owner.json(observationPath, 'PUT', { ...observedRule, request_id: randomUUID(), expected_revision: 1, override: null });
    expect((await roster(south!.id)).observation_policy).toMatchObject({ campus_revision: null, observation_hours_before: 2 });
    const recorded = await recorder.json<{ rows: Array<{ student_id: string; attendance_status: string }> }>(
      southAction, 'POST', change);
    expect(recorded.rows).toContainEqual(expect.objectContaining({ student_id: f.learner.id, attendance_status: 'present' }));
    const history = (id: string) => `${eventPath}/sessions/${id}/attendance/history?school_id=${f.schoolId}`;
    expect(await recorder.json(history(south!.id))).toMatchObject({
      time_zone: 'Pacific/Honolulu',
      items: [expect.objectContaining({ new_checked_in_at: change.records[0]!.observed_at })],
    });
    expect(await recorder.json(history(north!.id))).toMatchObject({ time_zone: 'UTC' });
    expect(await recorder.json(history(unknown!.id))).toMatchObject({ time_zone: institution.timezone });
    expect((await appointee.request(history(south!.id))).status).toBe(403);
    await owner.json(roles + '/responsibilities/' + appointment.id + '/revoke/', 'POST', { expected_revision: 1, reason: 'End synthetic appointment' });
    expect((await appointee.request(path)).status).toBe(403);
    expect(await owner.json(path)).toMatchObject({ revision: 2, override: null });
    await db.updateTable('institution_campuses').set({ timezone: 'Asia/Kathmandu' }).where('id', '=', f.south.id).execute();
    const reopened = await owner.json<Event>(eventPath + `?school_id=${f.schoolId}`);
    expect(reopened).toMatchObject({ time_zone: 'Pacific/Honolulu', place_label:'South Campus · Room 101',
      starts_at: iso(starts), sessions: [{time_zone:'Pacific/Honolulu',starts_at:iso(starts)}, {time_zone:'UTC'}, {time_zone:institution.timezone}] });

  }, 60_000);
  it('delegates observation timing alone and revokes replay with the campus appointment', async () => {
    const password = `Fictional-observation-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), delegate = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await delegate.login(f.otherTeacher.username, password, f.schoolId);
    const roles = `/api/v1/schools/${f.schoolId}/staff`;
    const base = `/api/v1/operating-rules/${f.schoolId}`;
    const south = base + '/campuses/' + f.south.id;
    const rulePath = south + '/event-observation';
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const definition = { name: 'Observation window editor', permissions: ['events.campus.observation_window.manage'] };
    expect((await owner.request(roles + '/access-roles/', 'POST', { ...definition, context_kind: 'building' })).status).toBe(400);
    const role = await owner.json<{ id: string }>(roles + '/access-roles/', 'POST', { ...definition, context_kind: 'campus' });
    expect((await delegate.request(rulePath)).status).toBe(403);
    const appointed = await owner.json<{ id: string }>(roles + '/role-assignments/', 'POST', {
      role_id: role.id, staff_profile_id: profile.id, scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date,
    });
    expect(await delegate.json(`/api/v1/schools/${f.schoolId}/campus-policy-access`)).toMatchObject({
      terms: [], campuses: [{ id: f.south.id, event_observation_window: true, event_attendance_window: false }],
    });
    const workspace = await delegate.json<{ areas: Array<{ key: string; surfaces: Array<{ key: string }> }> }>('/api/v1/workspace/');
    expect(workspace.areas.find(area => area.key === 'timetable')?.surfaces).toContainEqual(expect.objectContaining({ key: 'campus-rules' }));
    const current = await delegate.json<CampusEventObservationWindow>(rulePath);
    const input = { request_id: randomUUID(), expected_revision: current.revision, expected_institution_revision: current.institution_revision,
      override: { observation_hours_before: 1, observation_hours_after: 3 } };
    expect((await delegate.request(rulePath.replace(f.south.id, f.north.id), 'PUT', input)).status).toBe(403);
    expect((await delegate.request(south + '/event-attendance')).status).toBe(403);
    expect((await delegate.request(base + '/categories/events')).status).toBe(403);
    const saved = await delegate.json(rulePath, 'PUT', input);
    expect(saved).toMatchObject({ request_id: input.request_id, campus_id: f.south.id, revision: 1, override: input.override });
    expect(await delegate.json(rulePath, 'PUT', input)).toEqual(saved);
    await owner.json(roles + '/responsibilities/' + appointed.id + '/revoke/', 'POST', { expected_revision: 1, reason: 'End synthetic observation appointment' });
    expect((await delegate.request(rulePath)).status).toBe(403);
    expect((await delegate.request(rulePath, 'PUT', input)).status).toBe(403);
    expect(await owner.json(rulePath)).toMatchObject({ revision: 1, override: input.override });
  }, 60_000);

});
