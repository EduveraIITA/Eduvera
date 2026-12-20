import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { DatabaseService } from '../src/database/database.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { IsolatedAppHttp, type IsolatedHttpSession } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';

describe.runIf(enabled)('Work and protected-care notifications through the isolated app', () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;

  beforeAll(async () => {
    const source = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    db = new DatabaseService();
    await app.start(source);
  }, 30_000);

  afterAll(async () => { await app.stop(); await db?.destroy(); });

  it('saves only the signed-in recipient’s routine notification preferences', async () => {
    const password = 'Synthetic-Bell-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const owner = app.session(), teacher = app.session(), anonymous = app.session();
    await Promise.all([owner.login(f.owner.username, password, f.schoolId), teacher.login(f.teacher.username, password, f.schoolId)]);
    const path = '/api/v1/notifications/preferences/';
    expect(await owner.json(path)).toEqual({ revision: 0, muted_categories: [], editable: true });
    expect((await anonymous.request(path)).status).toBe(401);
    const change = { expected_revision: 0, muted_categories: ['equipment_activity'] };
    const saved = await owner.json(path, 'PATCH', change);
    expect(saved).toEqual({ revision: 1, muted_categories: ['equipment_activity'], editable: true });
    expect(await owner.json(path, 'PATCH', change)).toEqual(saved);
    expect(await teacher.json(path)).toEqual({ revision: 0, muted_categories: [], editable: true });
    expect((await owner.request(path, 'PATCH', { ...change, user_id: f.teacher.id })).status).toBe(400);
    expect((await owner.request(path, 'PATCH', { ...change, muted_categories: ['safeguarding'] })).status).toBe(400);
    expect((await owner.request(path, 'PATCH', { ...change, muted_categories: [] })).status).toBe(409);
    expect(await owner.json(path, 'PATCH', { expected_revision: 1, muted_categories: [] })).toEqual({ revision: 2, muted_categories: [], editable: true });
    const outcomes = await Promise.all(['equipment_activity','accommodation_activity'].map(category =>
      owner.request(path,'PATCH',{expected_revision:2,muted_categories:[category]})));
    expect(outcomes.map(result=>result.status).sort()).toEqual([200,409]);
    expect(await owner.json<{revision:number}>(path)).toMatchObject({revision:3});
    const expanded=await owner.json(path,'PATCH',{expected_revision:3,muted_categories:['fee_activity','dining_activity','repair_activity','feedback_activity','announcement_activity']});
    expect(expanded).toMatchObject({revision:4,muted_categories:['fee_activity','dining_activity','repair_activity','feedback_activity','announcement_activity']});
    const delivery=await owner.json('/api/v1/notifications/channels/');
    expect(delivery).toMatchObject({revision:4,in_app:{enabled:true},email:{enabled:false,available:false},push:{available:false}});
    expect((await owner.request('/api/v1/notifications/channels/email/','PATCH',{expected_revision:4,enabled:true})).status).toBe(400);
    expect((await anonymous.request('/api/v1/notifications/channels/')).status).toBe(401);


  }, 30_000);

  it('shows an activated assignment only to its current linked staff recipient and delivers protected-care links through the typed worker', async () => {
    const password = 'Synthetic-Operations-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const owner = app.session(), assigned = app.session(), unrelated = app.session();
    const participants = [[owner, f.owner], [assigned, f.teacher], [unrelated, f.otherTeacher]] as const;
    await Promise.all(participants.map(([session, account]) => session.login(account.username, password, f.schoolId)));
    const root = `/api/v1/schools/${f.schoolId}`;
    for (const session of [owner, assigned]) {
      await session.json('/api/v1/notifications/preferences/', 'PATCH', {
        expected_revision: 0, muted_categories: ['equipment_activity','accommodation_activity'],
      });
    }
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId).where('user_id', '=', f.teacher.id).executeTakeFirstOrThrow();
    const kind = await db.selectFrom('staff_responsibility_types').select('id').where('school_id', '=', f.schoolId).where('code', '=', 'class_teacher').executeTakeFirstOrThrow();
    const assignment = await owner.json<{ id: string; revision: number; status: string }>(root + '/staff/responsibilities/', 'POST', {
      responsibility_type_id: kind.id, staff_profile_id: profile.id, class_section_id: f.classId, subject_id: null,
      event_id: null, scope_label: 'Synthetic class work', starts_on: f.date, ends_on: null, starts_at: null, ends_at: null,
      location: '', notes: '', backup_staff_profile_id: null,
    });
    expect(assignment.status).toBe('active');
    const alerts = async (session: IsolatedHttpSession) => (await session.json<{ results: { id: string; title: string; link: string; body: string; attention_eligible: boolean }[] }>('/api/v1/notifications/')).results;
    const assignmentLink = `/areas/responsibilities/mine?assignment=${assignment.id}&assignment_revision=${assignment.revision}`;
    expect(await alerts(assigned)).toContainEqual(expect.objectContaining({ title: 'New work assignment', link: assignmentLink, attention_eligible: false }));
    expect((await alerts(unrelated)).some(row => row.link === assignmentLink)).toBe(false);
    await owner.json(root + `/staff/responsibilities/${assignment.id}/revoke/`, 'POST', { reason: 'Synthetic access removal.', expected_revision: assignment.revision });
    expect((await alerts(assigned)).some(row => row.link === assignmentLink)).toBe(false);

    const workspace = (session: IsolatedHttpSession) => session.json<{
      today: { attention: { total: number } };
      work: { items: { href: string }[] };
    }>('/api/v1/workspace/?projection_only=1');
    const attentionBefore = (await workspace(owner)).today.attention.total;
    const care = await assigned.json<{ id: string; revision: number; reporting_state: string }>(root + '/restricted-care/cases/', 'POST', {
      command_id: randomUUID(), student_id: null, intake_route: 'primary', source_kind: 'staff_observation', urgency: 'priority',
      concern_category: 'physical_safety', safety_state: 'unknown', ordinary_handler_involved: false, observed_at: null,
      details: 'Synthetic confidential statement for checking notification boundaries.',
    });
    expect(care.reporting_state).toBe('assessment_required');
    const event = await db.selectFrom('event_outbox').select('id').where('school_id', '=', f.schoolId)
      .where('aggregate_id', '=', care.id).where('event_type', '=', 'restricted_care.case.opened').executeTakeFirstOrThrow();
    const worker = new SchoolEventService(db) as unknown as { workerId: string; publishClaimedEvents(ids: string[]): Promise<number> };
    // The preview disables the background worker. Claim only the event created by this test.
    await db.updateTable('event_outbox').set({ published_by: worker.workerId, claim_expires_at: sql<Date>`now() + interval '30 seconds'` })
      .where('id', '=', event.id).executeTakeFirstOrThrow();
    expect(await worker.publishClaimedEvents([event.id])).toBe(1);
    expect(await worker.publishClaimedEvents([event.id])).toBe(0);
    const link = `/areas/care/concerns?section=cases&case=${care.id}&case_revision=${care.revision}`;
    const inbox = (session: IsolatedHttpSession, portal: 'principal' | 'teacher') =>
      session.json<{ items: { kind: string; href: string }[] }>(`/api/v1/requests/?portal=${portal}`);
    expect((await inbox(owner, 'principal')).items.filter(row => row.kind === 'restricted_care_case')).toEqual([
      expect.objectContaining({ href: link, source_revision: care.revision }),
    ]);
    expect(JSON.stringify(await inbox(assigned, 'teacher'))).not.toContain(care.id);
    const ownerWork = await workspace(owner);
    expect(ownerWork.today.attention.total).toBe(attentionBefore + 1);
    expect(ownerWork.work.items.filter(row => row.href.includes(care.id))).toEqual([expect.objectContaining({
      title: 'Review assigned care case', href: link, action_label: 'Open protected case', direction: 'needs_me',
      source: { domain: 'restricted_care', kind: 'restricted_care_case', id: care.id, action: 'review', revision: care.revision },
    })]);
    expect(JSON.stringify(ownerWork)).not.toMatch(/confidential statement|physical_safety|staff_observation/);
    for (const session of [assigned, unrelated]) {
      expect(JSON.stringify(await workspace(session))).not.toContain(care.id);
    }
    const notification = (await alerts(owner)).find(row => row.link === link);
    expect(notification).toMatchObject({ title: 'Protected care case updated', attention_eligible: true });
    expect(notification?.body).not.toContain('confidential statement');
    expect((await alerts(unrelated)).some(row => row.link === link)).toBe(false);
    expect((await owner.request(`/api/v1/notifications/${notification!.id}/read/`, 'POST', {})).status).toBe(400);
    await owner.json(`/api/v1/notifications/${notification!.id}/read/`, 'POST', { opened_target: `${link}&attention_notification_id=${notification!.id}` });
    expect((await workspace(owner)).work.items.some(row => row.href === link)).toBe(true);

    const carePath = root + `/restricted-care/cases/${care.id}/`;
    await owner.json(root + '/restricted-care/team-assignments/', 'POST', {
      user_id: f.otherTeacher.id, role_kind: 'deputy_lead', route_kind: 'primary', valid_from: '2020-01-01', valid_until: null,
    });
    const handover = await owner.json<{ revision: number }>(carePath + 'actions/', 'POST', {
      command_id: randomUUID(), action: 'reassign', expected_revision: care.revision, owner_user_id: f.otherTeacher.id,
      note: 'Synthetic protected handover to confirm the new owner sees the work.',
    });
    const newLink = `/areas/care/concerns?section=cases&case=${care.id}&case_revision=${handover.revision}`;
    expect(JSON.stringify(await workspace(owner))).not.toContain(care.id);
    expect((await owner.request(carePath)).status).toBe(404);
    expect((await workspace(unrelated)).work.items.filter(row => row.href === newLink)).toHaveLength(1);
    expect((await unrelated.request(carePath)).status).toBe(200);
    const assessed = await unrelated.json<{ revision: number }>(carePath + 'actions/', 'POST', {
      command_id: randomUUID(), action: 'reporting_decision', expected_revision: handover.revision,
      reporting_state: 'not_applicable', rationale: 'Synthetic reporting decision for the isolated fixture only.',
    });
    await unrelated.json(carePath + 'actions/', 'POST', {
      command_id: randomUUID(), action: 'transition', expected_revision: assessed.revision, status: 'closed',
      note: 'Synthetic fixture completed and retained in the protected case history.',
    });
    expect(JSON.stringify(await workspace(unrelated))).not.toContain(care.id);
    expect((await unrelated.request(carePath)).status).toBe(200);
  }, 30_000);
});
