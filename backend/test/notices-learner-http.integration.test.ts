import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/notice_learner_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();

describe.runIf(enabled)('Learner updates through authenticated ordinary HTTP', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('publishes an exact learner audience, records own responses, and protects guardian, unrelated and revoked access', async () => {
    const password = `Synthetic-notice-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), teacher = app.session(), learner = app.session(), second = app.session(), guardian = app.session();
    await Promise.all(([[owner,f.owner],[teacher,f.teacher],[learner,f.learner.actor],[second,f.secondLearner.actor],[guardian,f.guardian]] as const)
      .map(([session,actor]) => session.login(actor.username,password,f.schoolId)));
    const root = '/api/v1/notices';
    const make = (kind: string) => ({ school_id:f.schoolId,title:`Update ${kind}`,body:'Please review the campus update.',response_mode:'acknowledgement',response_options:[],priority:'normal',due_at:new Date(Date.now()+86400000).toISOString(),audiences:[{kind,class_section_id:f.classId}],idempotency_key:randomUUID() });
    const self = `?scope=self&student_id=${f.learner.id}`, dependent = `?scope=dependent&student_id=${f.learner.id}`;
    expect(await learner.json(root+self)).toMatchObject({ scope:'self',student_id:f.learner.id,results:[] });
    expect(await teacher.json(root+'/references?scope=responsibility&school_id='+f.schoolId)).toMatchObject({audience_kinds:expect.arrayContaining(['class_learners'])});
    expect((await teacher.request(root,'POST',{...make('school_learners'),audiences:[{kind:'school_learners'}]})).status).toBe(403);
    const draft = await teacher.json<{id:string;revision:number}>(root,'POST',make('class_learners'));
    const review = await teacher.json<{publication:{audience_hash:string;recipient_count:number}}>(`${root}/${draft.id}/action-review?operation=publish`);
    expect(review.publication.recipient_count).toBe(2);
    expect(await teacher.json(`${root}/${draft.id}/publish`,'POST',{expected_revision:draft.revision,expected_audience_hash:review.publication.audience_hash,idempotency_key:randomUUID()})).toMatchObject({recipient_count:2,status:'published'});
    expect(await learner.json(root+self)).toMatchObject({results:[expect.objectContaining({id:draft.id,student_id:f.learner.id,attention_reasons:expect.arrayContaining(['response_required'])})]});
    expect(await learner.json(`${root}/${draft.id}${self}`)).toMatchObject({can_manage:false,recipient:{recipient_role:'student',student_id:f.learner.id}});
    expect((await learner.json<{work:{items:{href:string}[]}}>('/api/v1/workspace/')).work.items).toContainEqual(expect.objectContaining({href:`/areas/messages/updates/${draft.id}${self}`}));
    expect((await second.request(`${root}/${draft.id}${self}`)).status).toBe(403);
    expect(await guardian.json(root+dependent)).toMatchObject({results:[]});
    expect((await guardian.request(`${root}/${draft.id}${dependent}`)).status).toBe(404);
    expect((await learner.request(root,'POST',make('class_learners'))).status).toBe(403);
    const row = await db.selectFrom('school_notice_recipients').select(['id','revision']).where('notice_id','=',draft.id).where('student_id','=',f.learner.id).executeTakeFirstOrThrow();
    const notification = (await sql<{id:string;link:string;visible:boolean}>`SELECT id,link,notification_is_currently_visible(id,${f.learner.actor.id}::uuid) AS visible FROM notifications WHERE recipient_id=${f.learner.actor.id}::uuid AND metadata->>'notice_recipient_id'=${row.id}`.execute(db)).rows[0]!;
    expect(notification).toMatchObject({visible:true,link:`/areas/messages/updates/${draft.id}${self}`});
    const eventVisible = async () => (await sql<{visible:boolean}>`SELECT event_user_is_authorized(${f.schoolId}::uuid,'notice.updated',${JSON.stringify({notice_id:draft.id,recipient_id:row.id})}::jsonb,${f.learner.actor.id}::uuid) AS visible`.execute(db)).rows[0]!.visible;
    expect(await eventVisible()).toBe(true);
    const opened = await learner.json<{revision:number;recipient_id:string}>(`${root}/${draft.id}/open`,'POST',{scope:'self',student_id:f.learner.id});
    expect(opened.recipient_id).toBe(row.id);
    const response = {scope:'self',student_id:f.learner.id,expected_revision:opened.revision,idempotency_key:randomUUID()};
    expect((await second.request(`${root}/${draft.id}/respond`,'POST',response)).status).toBe(403);
    const saved = await learner.json(`${root}/${draft.id}/respond`,'POST',response);
    expect(saved).toMatchObject({recipient_id:row.id,response_value:'acknowledged'});
    expect(await learner.json(`${root}/${draft.id}/respond`,'POST',response)).toEqual(saved);
    expect((await learner.json<{work:{items:{href:string}[]}}>('/api/v1/workspace/')).work.items).not.toContainEqual(expect.objectContaining({href:`/areas/messages/updates/${draft.id}${self}`}));
    const privateDraft = await owner.json<{id:string;revision:number}>(root,'POST',make('class_guardians'));
    await owner.json(`${root}/${privateDraft.id}/publish`,'POST',{expected_revision:privateDraft.revision,idempotency_key:randomUUID()});
    expect((await learner.request(`${root}/${privateDraft.id}${self}`)).status).toBe(404);
    expect(await guardian.json(`${root}/${privateDraft.id}${dependent}`)).toMatchObject({can_manage:false,recipient:{recipient_role:'guardian'}});
    await db.updateTable('school_memberships').set({is_active:false}).where('school_id','=',f.schoolId).where('user_id','=',f.learner.actor.id).where('role','=','student').execute();
    expect([403,404]).toContain((await learner.request(`${root}/${draft.id}${self}`)).status);
    expect(await eventVisible()).toBe(false);
    expect((await sql<{visible:boolean}>`SELECT notification_is_currently_visible(${notification.id}::uuid,${f.learner.actor.id}::uuid) AS visible`.execute(db)).rows[0]!.visible).toBe(false);
  }, 60_000);
});
