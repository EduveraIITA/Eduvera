import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/notice_canonical_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();

type Draft = { id: string; revision: number };
type Review = { publication: { audience_hash: string; recipient_count: number; app_count: number } };
type Workspace = { today: { now: { href: string }[] }; work: { items: { href: string }[] }; areas: { key: string; surfaces: { key: string; href: string }[] }[] };

describe.runIf(enabled)('Canonical adult learning notices through authenticated HTTP', () => {
  beforeAll(() => app.start(source, { startupTimeoutMs: 60_000 }), 70_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('publishes deduplicated native enrolments, records their own receipt, and revokes access with canonical identity', async () => {
    const password = `Synthetic-course-notice-${randomUUID()}!`;
    const f = await createLearningOfferingFixture(db);
    const offering = await f.create({ name: 'Native engineering workshop', participants: [f.reference(f.learner.person)] });
    const overlapping = await f.create({ name: 'Second workshop', participants: [f.reference(f.learner.person)] });
    const otherInstructor = await f.member('Other instructor');
    const unrelated = await f.create({ name: 'Unassigned workshop', participants: [f.reference(f.secondLearner.person)], instructor: f.reference(otherInstructor.person) });
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.instructor.actor.id, f.learner.actor.id, f.secondLearner.actor.id]).execute();
    await db.insertInto('school_memberships').values({ school_id: f.schoolId, user_id: f.instructor.actor.id, role: 'staff', is_active: true }).execute();
    for (const permission of ['messages.view', 'messages.send']) {
      await sql`INSERT INTO school_access_exceptions(school_id,user_id,permission,reason,source_kind,scope_kind,valid_from,valid_until,review_due_on,created_by)
        VALUES(${f.schoolId}::uuid,${f.instructor.actor.id}::uuid,${permission},'Explicit communication permission fixture','manual','institution',
          ${f.today}::date,${f.today}::date+30,${f.today}::date+30,${f.owner.id}::uuid)`.execute(db);
    }
    const owner = app.session(), faculty = app.session(), learner = app.session(), second = app.session();
    await Promise.all(([[owner,f.owner],[faculty,f.instructor.actor],[learner,f.learner.actor],[second,f.secondLearner.actor]] as const)
      .map(([session, actor]) => session.login(actor.username, password, f.schoolId)));

    const path = '/api/v1/notices', self = `?scope=self&person_id=${f.learner.id}`, secondSelf = `?scope=self&person_id=${f.secondLearner.id}`;
    expect((await learner.json<Workspace>('/api/v1/workspace/')).areas.find(area => area.key === 'messages')?.surfaces)
      .toContainEqual(expect.objectContaining({ key: `updates:person:${f.learner.id}`, href: `/areas/messages/updates${self}` }));
    expect(await learner.json(path + self)).toMatchObject({ results: [] });
    const input = (audiences: object[]) => ({ school_id: f.schoolId, title: 'Engineering lab safety', body: 'Please review the workshop safety checklist.',
      response_mode: 'acknowledgement', response_options: [], due_at: new Date(Date.now()+86400000).toISOString(), audiences, idempotency_key: randomUUID() });
    expect(await owner.json(path + '/references?scope=responsibility')).toMatchObject({ audience_kinds: expect.arrayContaining(['school_offering_learners','offering_learners']) });
    expect(await faculty.json(path + '/references?scope=responsibility')).toMatchObject({ offerings: expect.arrayContaining([expect.objectContaining({ id: offering.id })]) });
    expect((await faculty.request(path, 'POST', input([{ kind: 'offering_learners', offering_id: unrelated.id }]))).status).toBe(403);
    expect((await faculty.request(path, 'POST', input([{ kind: 'school_offering_learners' }]))).status).toBe(403);
    expect((await learner.request(path, 'POST', input([{ kind: 'offering_learners', offering_id: offering.id }]))).status).toBe(403);
    const draft = await faculty.json<Draft>(path, 'POST', input([{ kind: 'offering_learners', offering_id: offering.id }, { kind: 'offering_learners', offering_id: overlapping.id }]));
    const review = await faculty.json<Review>(`${path}/${draft.id}/action-review?operation=publish`);
    expect(review.publication).toMatchObject({ recipient_count: 1, app_count: 1 });
    const publish = { expected_revision: draft.revision, expected_audience_hash: review.publication.audience_hash, idempotency_key: randomUUID() };
    expect((await faculty.request(`${path}/${draft.id}/publish`, 'POST', { expected_revision: draft.revision, idempotency_key: randomUUID() })).status).toBe(400);
    expect((await faculty.request(`${path}/${draft.id}/publish`, 'POST', { ...publish, expected_audience_hash: '0'.repeat(64), idempotency_key: randomUUID() })).status).toBe(409);
    expect(await faculty.json(`${path}/${draft.id}/publish`, 'POST', publish)).toMatchObject({ recipient_count: 1, status: 'published' });
    const row = await db.selectFrom('school_notice_recipients').select(['id','person_id','recipient_role','student_id','guardian_id','user_id']).where('notice_id','=',draft.id).executeTakeFirstOrThrow();
    expect(row).toMatchObject({ person_id: f.learner.id, recipient_role: 'person', student_id: null, guardian_id: null, user_id: f.learner.actor.id });
    expect(await learner.json(path + self)).toMatchObject({ scope: 'self', person_id: f.learner.id, results: [expect.objectContaining({ id: draft.id, attention_reasons: expect.arrayContaining(['response_required']) })] });
    expect(await learner.json(`${path}/${draft.id}${self}`)).toMatchObject({ can_manage: false, recipient: { id: row.id, person_id: f.learner.id } });
    expect(await second.json(path + secondSelf)).toMatchObject({ results: [] });
    expect((await second.request(`${path}/${draft.id}${self}`)).status).toBe(403);
    expect((await second.request(`${path}/${draft.id}${secondSelf}`)).status).toBe(404);
    const href = `/areas/messages/updates/${draft.id}${self}`;
    let workspace = await learner.json<Workspace>('/api/v1/workspace/');
    expect(workspace.work.items).toContainEqual(expect.objectContaining({ href }));
    expect(workspace.areas.find(area => area.key === 'messages')?.surfaces).toContainEqual(expect.objectContaining({ key: `updates:person:${f.learner.id}`, href: `/areas/messages/updates${self}` }));
    const notification = (await sql<{ id: string; link: string; visible: boolean }>`SELECT id,link,notification_is_currently_visible(id,${f.learner.actor.id}::uuid) AS visible
      FROM notifications WHERE recipient_id=${f.learner.actor.id}::uuid AND metadata->>'notice_recipient_id'=${row.id}`.execute(db)).rows[0]!;
    expect(notification).toMatchObject({ visible: true, link: href });
    const eventVisible = async () => (await sql<{ visible: boolean }>`SELECT event_user_is_authorized(${f.schoolId}::uuid,'notice.updated',
      ${JSON.stringify({ notice_id: draft.id, recipient_id: row.id })}::jsonb,${f.learner.actor.id}::uuid) AS visible`.execute(db)).rows[0]!.visible;
    expect(await eventVisible()).toBe(true);
    await sql`UPDATE learning_offering_teaching_assignments SET ends_on=${f.today}::date,ended_by=${f.owner.id}::uuid,
      ended_at=now(),end_reason='Teaching reassignment',revision=revision+1
      WHERE school_id=${f.schoolId}::uuid AND offering_id=${overlapping.id}::uuid AND person_id=${f.instructor.id}::uuid`.execute(db);
    expect((await faculty.request(`${path}/${draft.id}?scope=responsibility`)).status).toBe(404);
    expect(await learner.json(`${path}/${draft.id}${self}`)).toMatchObject({ can_manage: false, recipient: { id: row.id } });
    const own = { scope: 'self', person_id: f.learner.id };
    const opened = await learner.json<{ revision: number }>(`${path}/${draft.id}/open`, 'POST', own);
    const response = { ...own, expected_revision: opened.revision, idempotency_key: randomUUID() };
    expect((await second.request(`${path}/${draft.id}/respond`, 'POST', response)).status).toBe(403);
    const saved = await learner.json(`${path}/${draft.id}/respond`, 'POST', response);
    expect(saved).toMatchObject({ recipient_id: row.id, response_value: 'acknowledged' });
    expect(await learner.json(`${path}/${draft.id}/respond`, 'POST', response)).toEqual(saved);
    workspace = await learner.json<Workspace>('/api/v1/workspace/');
    expect(workspace.work.items).not.toContainEqual(expect.objectContaining({ href }));
    const all = await owner.json<Draft>(path, 'POST', { ...input([{ kind: 'school_offering_learners' }, { kind: 'offering_learners', offering_id: offering.id }]),
      title: 'Engineering campus information', response_mode: 'information', due_at: null });
    const allReview = await owner.json<Review>(`${path}/${all.id}/action-review?operation=publish`);
    expect(allReview.publication.recipient_count).toBe(2);
    await owner.json(`${path}/${all.id}/publish`, 'POST', { expected_revision: all.revision, expected_audience_hash: allReview.publication.audience_hash, idempotency_key: randomUUID() });
    const secondWorkspace = await second.json<Workspace>('/api/v1/workspace/');
    expect(secondWorkspace.today.now).toContainEqual(expect.objectContaining({ href: `/areas/messages/updates/${all.id}${secondSelf}` }));
    expect(secondWorkspace.work.items).not.toContainEqual(expect.objectContaining({ href: `/areas/messages/updates/${all.id}${secondSelf}` }));
    expect(await db.selectFrom('students').select('id').where('school_id','=',f.schoolId).execute()).toHaveLength(0);
    await db.updateTable('school_memberships').set({ is_active: false }).where('school_id','=',f.schoolId).where('user_id','=',f.learner.actor.id).execute();
    expect([403,404]).toContain((await learner.request(`${path}/${draft.id}${self}`)).status);
    expect(await eventVisible()).toBe(false);
    expect((await sql<{ visible: boolean }>`SELECT notification_is_currently_visible(${notification.id}::uuid,${f.learner.actor.id}::uuid) AS visible`.execute(db)).rows[0]!.visible).toBe(false);
  }, 90_000);
});
