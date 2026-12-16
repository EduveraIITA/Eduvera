import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

describe.runIf(process.env.TEST_DATABASE_ISOLATED === 'true')('Assessment pilot through compiled HTTP', () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;
  beforeAll(async () => {
    db = new DatabaseService();
    await app.start(requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL));
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  type Assessment = { id: string; revision: number; status: string; pilot_single_reviewer: boolean; moderator_user_id?: string };
  it('requires sole staff authority, records a reviewed result, and switches an open pilot to independent review', async () => {
    const password = 'Synthetic-Pilot-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const admin = app.session();
    await admin.login(f.owner.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}/assessments`;
    const today = f.date;
    const term = await db.selectFrom('academic_terms').select('starts_on').where('id', '=', f.termId).executeTakeFirstOrThrow();
    const starts = new Date(term.starts_on).toISOString().slice(0, 10);
    const cycle = await admin.json<{ id: string }>(root + '/cycles/', 'POST', {
      term_id: f.termId, name: 'Pilot cycle', code: 'PILOT', starts_on: starts, ends_on: today,
    });
    const subject = await db.insertInto('subjects').values({ school_id: f.schoolId, name: 'Pilot science', short_name: 'Science', code: 'PILOT' }).returning('id').executeTakeFirstOrThrow();
    const draft = {
      cycle_id: cycle.id, class_section_id: f.classId, subject_id: subject.id, title: 'Pilot quiz',
      assessment_kind: 'quiz', maximum_marks: 20, scheduled_at: today + 'T10:00:00.000Z',
      duration_minutes: 40, examiner_user_id: f.owner.id, evidence_requirement: 'none',
    };
    const pilot = { ...draft, pilot_single_reviewer: true, moderator_user_id: null };
    expect((await admin.request(root + '/', 'POST', { ...draft, moderator_user_id: f.owner.id })).status).toBe(400);
    expect((await admin.request(root + '/', 'POST', pilot)).status).toBe(400);
    await db.updateTable('school_memberships').set({ is_active: false }).where('school_id', '=', f.schoolId)
      .where('user_id', 'in', [f.teacher.id, f.otherTeacher.id]).execute();
    expect(await admin.json(root + '/workspace/')).toMatchObject({ pilot_single_reviewer_available: true });

    async function stage(title: string) {
      let row = await admin.json<Assessment>(root + '/', 'POST', { ...pilot, title });
      expect(row.pilot_single_reviewer).toBe(true);
      const endpoint = `${root}/${row.id}`;
      expect(await admin.json(endpoint + '/')).toMatchObject({
        pilot_review_available: true, assessment: { examiner_user_id: f.owner.id, moderator_user_id: null },
      });
      for (const action of ['schedule', 'open-marking']) {
        row = await admin.json<Assessment>(`${endpoint}/actions/${action}/`, 'POST', { expected_revision: row.revision });
      }
      const register = await admin.json<{ results: { id: string; revision: number }[] }>(endpoint + '/');
      expect(register.results).toHaveLength(2);
      const recorded = await admin.json<Assessment>(endpoint + '/results/', 'POST', {
        expected_assessment_revision: row.revision,
        results: register.results.map(result => ({ result_id: result.id, expected_revision: result.revision, outcome: 'scored', marks: 18, reason: 'Initial marking' })),
      });
      return await admin.json<Assessment>(endpoint + '/actions/submit/', 'POST', {
        expected_revision: recorded.revision, idempotency_key: randomUUID(),
      });
    }

    const submitted = await stage('Solo review');
    const approve = `${root}/${submitted.id}/actions/approve/`;
    expect((await admin.request(approve, 'POST', { expected_revision: submitted.revision })).status).toBe(400);
    const review = { expected_revision: submitted.revision, idempotency_key: randomUUID(), note: 'Checked both scripts against the marking rubric.' };
    const moderated = await admin.json<Assessment>(approve, 'POST', review);
    expect(moderated).toMatchObject({ status: 'moderated', pilot_single_reviewer: true });
    await expect(db.updateTable('assessments').set({ moderation_note: '  ' })
      .where('id', '=', submitted.id).execute()).rejects.toMatchObject({ code: '23514' });
    expect(await admin.json(approve, 'POST', review)).toEqual(moderated);
    const audit = await sql`SELECT actor_id, metadata FROM assessment_audits WHERE assessment_id=${submitted.id}::uuid AND action='assessment.approve'`.execute(db);
    expect(audit.rows).toEqual([{ actor_id: f.owner.id, metadata: { note: review.note, review_policy: 'pilot_single_reviewer' } }]);
    expect(await admin.json(`${root}/${submitted.id}/actions/publish/`, 'POST', { expected_revision: moderated.revision, note: 'Release reviewed results' })).toMatchObject({ status: 'published' });

    const pending = await stage('Independent handover');
    await db.updateTable('school_memberships').set({ is_active: true }).where('school_id', '=', f.schoolId).where('user_id', '=', f.teacher.id).execute();
    const endpoint = `${root}/${pending.id}`;
    expect(await admin.json(endpoint + '/')).toMatchObject({ pilot_review_available: false });
    expect((await admin.request(endpoint + '/actions/approve/', 'POST', { ...review, idempotency_key: randomUUID(), expected_revision: pending.revision })).status).toBe(409);
    const assignment = { expected_revision: pending.revision, idempotency_key: randomUUID(), moderator_user_id: f.teacher.id, note: 'A second staff member joined.' };
    const transferred = await admin.json<Assessment>(endpoint + '/actions/assign-moderator/', 'POST', assignment);
    expect(transferred).toMatchObject({ pilot_single_reviewer: false, moderator_user_id: f.teacher.id, status: 'submitted' });
    expect(await admin.json(endpoint + '/actions/assign-moderator/', 'POST', assignment)).toEqual(transferred);
    expect((await admin.request(endpoint + '/actions/approve/', 'POST', { ...review, idempotency_key: randomUUID(), expected_revision: transferred.revision })).status).toBe(403);
    const moderator = app.session();
    await moderator.login(f.teacher.username, password, f.schoolId);
    expect(await moderator.json(endpoint + '/actions/approve/', 'POST', {
      expected_revision: transferred.revision, idempotency_key: randomUUID(), note: 'Independently verified the scored register.',
    })).toMatchObject({ status: 'moderated', pilot_single_reviewer: false });
  }, 30_000);

  it('lets an appointed teacher plan their first class test through the ordinary Assessments entry', async () => {
    const password = 'Synthetic-First-Class-Test-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const admin = app.session(), staff = app.session(), unrelated = app.session();
    await admin.login(f.owner.username, password, f.schoolId);
    await staff.login(f.teacher.username, password, f.schoolId);
    await unrelated.login(f.otherTeacher.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}/assessments`;
    const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const cycle = await admin.json<{ id: string }>(root + '/cycles/', 'POST', {
      term_id: f.termId, name: 'Teaching and assessment cycle', code: 'CLASS-TEST', starts_on: date(-10), ends_on: date(15),
    });
    const subject = await db.insertInto('subjects').values({ school_id: f.schoolId, name: 'Data literacy',
      short_name: 'Data', code: 'DATA' }).returning('id').executeTakeFirstOrThrow();
    const otherSubject = await db.insertInto('subjects').values({ school_id: f.schoolId, name: 'Design',
      short_name: 'Design', code: 'DESIGN' }).returning('id').executeTakeFirstOrThrow();
    const appointment = await db.insertInto('class_section_staff_assignments').values({
      school_id: f.schoolId, class_section_id: f.classId, user_id: f.teacher.id, role: 'subject_teacher',
      subject_id: subject.id, valid_from: date(-2), valid_until: date(10), assigned_by: f.owner.id,
    }).returning('id').executeTakeFirstOrThrow();
    const manifest = (actor: typeof staff) => actor.json<{ revision: string; areas: { key: string; capabilities: string[]; surfaces: { href: string }[] }[] }>('/api/v1/workspace/');
    const workspace = () => staff.json(root + '/workspace/?academic_context=offering_v1');
    expect(await workspace()).toMatchObject({ mode: 'staff', can_plan_class_test: true, assessments: [],
      references: { subjects: [{ id: subject.id, class_section_ids: [f.classId] }] } });
    const initial = await manifest(staff);
    expect(initial.areas.find(area => area.key === 'assessments')).toMatchObject({
      capabilities: ['assessments.view'], surfaces: [{ href: '/areas/assessments/assigned' }],
    });
    expect(initial.areas.some(area => area.key === 'reports')).toBe(false);
    expect((await manifest(unrelated)).areas.some(area => area.key === 'assessments')).toBe(false);

    const body = {
      cycle_id: cycle.id, class_section_id: f.classId, subject_id: subject.id, title: 'Reading a data table',
      assessment_kind: 'class_test', maximum_marks: 20, scheduled_at: date(2) + 'T12:00:00.000Z', duration_minutes: 30,
      examiner_user_id: f.teacher.id, moderator_user_id: f.owner.id,
    };
    expect((await staff.request(root + '/', 'POST', { ...body, subject_id: otherSubject.id })).status).toBe(403);
    expect((await staff.request(root + '/', 'POST', { ...body, moderator_user_id: f.otherTeacher.id })).status).toBe(400);
    await db.updateTable('class_section_staff_assignments').set({ valid_until: date(-1) }).where('id', '=', appointment.id).execute();
    expect(await workspace()).toMatchObject({ mode: 'staff', can_plan_class_test: false, assessments: [] });
    const ended = await manifest(staff);
    expect(ended.areas.some(area => area.key === 'assessments')).toBe(false);
    expect(ended.revision).not.toBe(initial.revision);
    expect((await staff.request(root + '/', 'POST', body)).status).toBe(403);
    await db.updateTable('class_section_staff_assignments').set({ valid_from: date(1), valid_until: date(10) }).where('id', '=', appointment.id).execute();
    expect((await manifest(staff)).areas.some(area => area.key === 'assessments')).toBe(false);
    expect((await staff.request(root + '/', 'POST', body)).status).toBe(403);
    await db.updateTable('class_section_staff_assignments').set({ valid_from: date(-2) }).where('id', '=', appointment.id).execute();

    const planned = await staff.json<Assessment>(root + '/', 'POST', body);
    expect(planned.status).toBe('draft');
    expect(await staff.json(root + '/' + planned.id + '/')).toMatchObject({
      viewer_role: 'examiner', assessment: { examiner_user_id: f.teacher.id, moderator_user_id: f.owner.id },
    });
    expect((await unrelated.request(root + '/' + planned.id + '/')).status).toBe(403);
    const weekday = new Date(date(2) + 'T12:00:00Z').getUTCDay() || 7;
    await db.insertInto('timetable_slots').values({
      class_section_id: f.classId, term_id: f.termId, weekday, period_number: 1,
      starts_at: '12:00', ends_at: '13:00', slot_type: 'class', title: 'Data teaching period',
      subject_id: subject.id, teacher_user_id: f.teacher.id,
    }).execute();
    expect((await staff.request(root + '/' + planned.id + '/actions/schedule/', 'POST', { expected_revision: planned.revision })).status).toBe(403);
    expect(await admin.json(root + '/' + planned.id + '/actions/schedule/', 'POST', { expected_revision: planned.revision }))
      .toMatchObject({ id: planned.id, status: 'scheduled' });
  }, 30_000);

  it('revises a draft with scoped authority, shows scheduled work separately from results, and discards a draft', async () => {
    const password = 'Synthetic-Draft-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const admin = app.session(), staff = app.session();
    await admin.login(f.owner.username, password, f.schoolId);
    await staff.login(f.teacher.username, password, f.schoolId);
    const school = `/api/v1/schools/${f.schoolId}`, root = school + '/assessments';
    const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0,10);
    const cycle = await admin.json<{ id: string }>(root + '/cycles/', 'POST', {
      term_id: f.termId, name: 'Draft cycle', code: 'DRAFT', starts_on: date(-5), ends_on: date(14),
    });
    const subject = await db.insertInto('subjects').values({
      school_id: f.schoolId, name: 'Draft science', short_name: 'Science', code: 'DRAFT',
    }).returning('id').executeTakeFirstOrThrow();

    const input = {
      cycle_id: cycle.id, class_section_id: f.classId, subject_id: subject.id, title: 'Draft quiz',
      assessment_kind: 'quiz', maximum_marks: 20, scheduled_at: date(3) + 'T10:00:00.000Z',
      duration_minutes: 40, examiner_user_id: f.teacher.id, moderator_user_id: f.otherTeacher.id,
    };
    const draft = await admin.json<Assessment>(root + '/', 'POST', input);
    const endpoint = `${root}/${draft.id}/`, edit = endpoint + 'actions/revise-draft-time/';
    const request = { expected_revision: draft.revision, scheduled_at: date(1) + 'T11:00:00.000Z', duration_minutes: 30 };
    expect((await staff.request(edit, 'POST', request)).status).toBe(403);
    expect((await admin.request(edit, 'POST', { ...request, scheduled_at: date(20) + 'T11:00:00.000Z' })).status).toBe(400);
    const revised = await admin.json<Assessment>(edit, 'POST', request);
    expect(revised).toMatchObject({ id:draft.id, status:'draft', revision:draft.revision+1, duration_minutes:30 });
    expect((await admin.request(edit, 'POST', request)).status).toBe(409);
    expect(await admin.json(endpoint)).toMatchObject({
      assessment: { revision:revised.revision, scheduled_at:expect.stringContaining(date(1)), duration_minutes:30 },
    });
    await admin.json(endpoint + 'actions/schedule/', 'POST', { expected_revision: revised.revision });
    const review = await admin.json(school + '/principal-insights/?days=28&threshold=50');
    expect(review).toMatchObject({ learning: [], upcoming_assessments: [{ id:draft.id, title:input.title }] });
    const classTest = await admin.json<Assessment>(root + '/', 'POST', {
      ...input, title: 'Class test', assessment_kind: 'class_test', scheduled_at: date(0) + 'T12:00:00.000Z',
    });
    const classTestRoot = `${root}/${classTest.id}/actions`;
    expect((await admin.request(classTestRoot + '/schedule/', 'POST', { expected_revision: classTest.revision })).status).toBe(400);
    const futureDate = date(2);
    const weekday = new Date(futureDate + 'T12:00:00Z').getUTCDay() || 7;
    await db.insertInto('timetable_slots').values({
      class_section_id:f.classId, term_id:f.termId, weekday, period_number:1,
      starts_at:'12:00', ends_at:'13:00', slot_type:'class', title:'Future teaching period',
      subject_id:subject.id, teacher_user_id:f.teacher.id,
    }).execute();
    const corrected = await admin.json<Assessment>(classTestRoot + '/revise-draft-time/', 'POST', {
      expected_revision:classTest.revision, scheduled_at:futureDate + 'T12:00:00.000Z', duration_minutes:30,
    });
    expect(await admin.json(classTestRoot + '/schedule/', 'POST', { expected_revision:corrected.revision }))
      .toMatchObject({ id:classTest.id, status:'scheduled' });
    const unwanted = await admin.json<Assessment>(root + '/', 'POST', { ...input, title: 'Discarded draft' });
    const cancel = `${root}/${unwanted.id}/actions/cancel/`;
    expect((await admin.request(cancel, 'POST', { expected_revision: unwanted.revision })).status).toBe(400);
    expect(await admin.json(cancel, 'POST', { expected_revision: unwanted.revision, note: 'Created in error' }))
      .toMatchObject({ id:unwanted.id, status:'cancelled' });
    expect(await admin.json(`${root}/${unwanted.id}/`)).toMatchObject({ assessment: { status:'cancelled' } });
  }, 30_000);

});
