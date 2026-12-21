import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll,describe,expect,it } from 'vitest';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled=process.env.TEST_DATABASE_ISOLATED==='true';
if(enabled)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
describe.skipIf(!enabled)('photo attendance owner change privacy',()=>{
  let db:DatabaseService;
  afterAll(async()=>db?.destroy());
  it('delivers a neutral setup hint only to current photo-authorized class staff',async()=>{
    db=new DatabaseService();
    const f=await createClassPracticeFixture(db), providerId=randomUUID(), profileId=randomUUID();
    await sql`INSERT INTO photo_attendance_profiles(id,school_id,class_section_id,student_id,provider_class_id,provider_student_id,sample_count,authorization_reference,enrolled_by)
      VALUES(${profileId}::uuid,${f.schoolId}::uuid,${f.classId}::uuid,${f.learner.id}::uuid,${providerId},${randomUUID()},1,'Synthetic authorized fixture',${f.owner.id}::uuid)`.execute(db);
    await sql`UPDATE photo_attendance_profiles SET sample_count=2 WHERE id=${profileId}::uuid`.execute(db);
    const events=(await sql<{payload:unknown;audience_user_ids:string[];valid:boolean;learner_allowed:boolean;other_allowed:boolean}>`SELECT payload,audience_user_ids,
      event_source_is_valid(school_id,event_type,aggregate_type,aggregate_id,payload) valid,
      event_user_is_authorized(school_id,event_type,payload,${f.learner.actor.id}::uuid) learner_allowed,
      event_user_is_authorized(school_id,event_type,payload,${f.otherTeacher.id}::uuid) other_allowed
      FROM event_outbox WHERE school_id=${f.schoolId}::uuid AND event_type='private_owner.photo-attendance.changed'`.execute(db)).rows;
    expect(events).toHaveLength(2);
    for(const event of events) {
      expect(event).toMatchObject({audience_user_ids:[f.owner.id],valid:true,learner_allowed:false,other_allowed:false});
      expect(JSON.stringify(event.payload)).not.toContain(providerId);
      expect(JSON.stringify(event.payload)).not.toContain(f.learner.id);
    }
  });
});
