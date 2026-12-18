import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { assertSpaceCanBecomeResidential } from '../src/common/campus-space-use.js';
import { WorkspaceRepository } from '../src/workspace/workspace.repository.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import { RequestsService } from '../src/requests/requests.service.js';
import { createLiveExecutionEnvironment } from '../src/campus-model-core/execution-environment.runtime.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/work_clocks_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 3 }) }) }) as DatabaseService;
afterAll(() => db.destroy());
const addDay = (day: string, count: number) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0,10);

describe.skipIf(!enabled)('Academic Work operating clocks', () => {
  it('uses the class campus day, next actual lesson and retained teacher appointment rather than the institution weekday', async () => {
    const f=await createClassPracticeFixture(db,{namedCalendar:true});
    const siteDay=addDay(f.date,1),nextDay=addDay(siteDay,2),instant=`${siteDay}T12:30:00Z`;
    await db.updateTable('schools').set({timezone:'Pacific/Kiritimati'}).where('id','=',f.schoolId).execute();
    const site=await db.insertInto('institution_campuses').values({school_id:f.schoolId,campus_type:'branch',name:'Honolulu site',code:'HNL-WORK',timezone:'Pacific/Honolulu',created_by:f.owner.id,updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
    const sibling=await db.insertInto('institution_campuses').values({school_id:f.schoolId,campus_type:'branch',name:'Eastern site',code:'EAST-WORK',timezone:'Pacific/Kiritimati',created_by:f.owner.id,updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
    const term=await db.selectFrom('academic_terms').select(['academic_year','calendar_id']).where('id','=',f.termId).executeTakeFirstOrThrow();
    const draftClass=await db.insertInto('class_sections').values({school_id:f.schoolId,academic_year:term.academic_year,calendar_id:term.calendar_id,grade:'8',section:'B'}).returning('id').executeTakeFirstOrThrow();
    for(const classId of [f.classId,draftClass.id])await db.insertInto('class_campus_placements').values({school_id:f.schoolId,class_section_id:classId,campus_id:site.id,assigned_by:f.owner.id,effective_from:siteDay,effective_until:null}).execute();
    const offline=await db.insertInto('school_people').values({school_id:f.schoolId,first_name:'Offline',last_name:'Teacher'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('staff_profiles').values({school_id:f.schoolId,person_id:offline.id,staff_code:'OFFLINE-QA',user_id:null,staff_kind:'teaching',designation:'Teacher',employment_type:'full_time',status:'active',created_by:f.owner.id,updated_by:f.owner.id}).execute();
    const subject=await db.insertInto("subjects").values({school_id:f.schoolId,code:"WORKCLOCK",name:"Work clock subject",short_name:"Clock"}).returning("id").executeTakeFirstOrThrow();
    const room=await db.insertInto("campus_spaces").values({school_id:f.schoolId,campus_id:site.id,parent_space_id:null,name:"Clock room",code:"CLOCK-ROOM",kind:"classroom",capacity:30,attributes:{},created_by:f.owner.id,updated_by:f.owner.id}).returning("id").executeTakeFirstOrThrow();
    const version=async(classId:string,day:string)=> (await sql<{id:string}>`INSERT INTO schedule_versions(school_id,term_id,class_section_id,starts_on,ends_on,created_by)
      VALUES(${f.schoolId}::uuid,${f.termId}::uuid,${classId}::uuid,${day}::date,${day}::date,${f.owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
    async function publish(day:string){
      const schedule=await version(f.classId,day),weekday=new Date(day+'T12:00:00Z').getUTCDay()||7;
      const gap=randomUUID(),assigned=randomUUID(),registered=randomUUID();
      const clock=(start:string,end:string)=>({[day]:{timezone:'Pacific/Honolulu',campus_id:site.id,starts_at:`${day}T${start}:00-10:00`,ends_at:`${day}T${end}:00-10:00`}});
      await sql`INSERT INTO schedule_periods(id,version_id,weekday,period_number,starts_at,ends_at,title,slot_type,teacher_person_id,operating_clocks)
        VALUES(${gap}::uuid,${schedule.id}::uuid,${weekday},1,'09:00','10:00','Unassigned QA','class',NULL,${JSON.stringify(clock('09:00','10:00'))}::jsonb),
          (${assigned}::uuid,${schedule.id}::uuid,${weekday},2,'10:00','11:00','Offline staff QA','class',${offline.id}::uuid,${JSON.stringify(clock('10:00','11:00'))}::jsonb)`.execute(db);
      await sql`INSERT INTO schedule_periods(id,version_id,weekday,period_number,starts_at,ends_at,title,slot_type,subject_id,teacher_user_id,space_id,operating_clocks)
        VALUES(${registered}::uuid,${schedule.id}::uuid,${weekday},3,'08:00','09:00','Registered lesson QA','class',${subject.id}::uuid,${f.teacher.id}::uuid,${day===siteDay?room.id:null}::uuid,${JSON.stringify(clock('08:00','09:00'))}::jsonb)`.execute(db);
      await sql`UPDATE schedule_versions SET state='published',published_at=now() WHERE id=${schedule.id}::uuid`.execute(db);
      return {gap,assigned,registered};
    }
    const todayPeriods=await publish(siteDay);
    await publish(addDay(siteDay,1));
    const later=await publish(nextDay);
    await db.insertInto('campus_teaching_closures').values({school_id:f.schoolId,campus_id:site.id,date:addDay(siteDay,1),label:'Site closure',reason:'Synthetic local closure',kind:'local_holiday',created_by:f.owner.id,updated_by:f.owner.id}).execute();
    const draft=async(day:string)=>db.transaction().execute(async tx=>{
      const plan=(await sql<{id:string}>`INSERT INTO day_plans(school_id,term_id,class_section_id,date,owner_id,planning_campus_id)
      VALUES(${f.schoolId}::uuid,${f.termId}::uuid,${f.classId}::uuid,${day}::date,${f.owner.id}::uuid,${site.id}::uuid) RETURNING id`.execute(tx)).rows[0]!;
      await sql`INSERT INTO day_plan_versions(school_id,plan_id,version,state,created_by) VALUES(${f.schoolId}::uuid,${plan.id}::uuid,1,'draft',${f.owner.id}::uuid)`.execute(tx);
      await sql`UPDATE day_plans SET draft_version=1 WHERE id=${plan.id}::uuid`.execute(tx);return plan.id;
    });
    const todayDraft=await draft(siteDay),nextDraft=await draft(nextDay),farDraft=await draft(addDay(nextDay,2));
    const scheduleDraft=await version(draftClass.id,siteDay);
    const service=new RequestsService(db);
    const environment=createLiveExecutionEnvironment({institution_id:f.schoolId,clock:{now:()=>new Date(instant),nowIso:()=>instant}});
    await executionEnvironmentStorage.run(environment,async()=>{
      const inbox=await service.inbox(f.owner,{portal:'principal'});
      const dayDrafts=inbox.items.filter(item=>item.kind==='day_plan_draft');
      expect(dayDrafts.map(item=>item.source_id).sort()).toEqual([todayDraft,nextDraft].sort());
      expect(dayDrafts.find(item=>item.source_id===todayDraft)).toMatchObject({status_label:'Needed today',priority:'urgent'});
      expect(dayDrafts.find(item=>item.source_id===nextDraft)?.href).toContain(nextDay);
      expect(dayDrafts.map(item=>item.source_id)).not.toContain(farDraft);
      expect(inbox.items.find(item=>item.kind==='schedule_draft'&&item.source_id===scheduleDraft.id)).toMatchObject({priority:'urgent'});
      const gaps=inbox.items.filter(item=>item.kind==='teaching_assignment_gap');
      expect(gaps.map(item=>item.source_id).sort()).toEqual([`${todayPeriods.gap}:${siteDay}`,`${later.gap}:${nextDay}`].sort());
      expect(gaps.find(item=>item.source_id===`${todayPeriods.gap}:${siteDay}`)).toMatchObject({priority:'urgent',due_at:`${siteDay}T20:00:00.000Z`});
      const probe=service as unknown as {principalOperationalItems(scope:{school_id:string;school_name:string;timezone:string;student_id:null;student_name:null;work_campus_id:string}):Promise<typeof inbox.items>};
      const filtered=await probe.principalOperationalItems({school_id:f.schoolId,school_name:'Synthetic',timezone:'Pacific/Kiritimati',student_id:null,student_name:null,work_campus_id:sibling.id});
      expect(filtered.filter(item=>['day_plan_draft','schedule_draft','teaching_assignment_gap'].includes(item.kind))).toEqual([]);
    });
    const attendanceProbe=service as unknown as {subjectAttendanceCompletionItems(user:typeof f.teacher,scope:{school_id:string;work_campus_id:string},portal:'teacher'|'principal',now:Date):Promise<Array<{source_id:string;href:string;due_at:string}>>};
    const attendanceScope={school_id:f.schoolId,work_campus_id:site.id};
    const work=async(portal:'teacher'|'principal',instant:string,scope=attendanceScope)=>attendanceProbe.subjectAttendanceCompletionItems(portal==='teacher'?f.teacher:f.owner,scope,portal,new Date(instant));
    expect(await work('teacher',siteDay+'T19:29:00Z')).toHaveLength(0);
    expect(await work('teacher',siteDay+'T19:31:00Z')).toEqual([expect.objectContaining({source_id:todayPeriods.registered,due_at:siteDay+'T19:30:00.000Z',href:'/areas/attendance/registers?date='+siteDay})]);
    expect(await work('principal',siteDay+'T20:29:00Z')).toHaveLength(0);
    expect(await work('principal',siteDay+'T20:31:00Z')).toHaveLength(1);
    expect(await work('teacher',siteDay+'T19:31:00Z',{school_id:f.schoolId,work_campus_id:sibling.id})).toHaveLength(0);
    await expect(db.transaction().execute(tx=>assertSpaceCanBecomeResidential(tx,f.schoolId,room.id,siteDay+'T18:59:00Z'))).rejects.toThrow('effective teaching commitment');
    await expect(db.transaction().execute(tx=>assertSpaceCanBecomeResidential(tx,f.schoolId,room.id,siteDay+'T19:00:00Z'))).resolves.toBeUndefined();
    await db.updateTable('enrollments').set({enrolled_on:addDay(siteDay,1)}).where('student_id','=',f.learner.id).execute();
    const repository=new WorkspaceRepository(db,new ResponsibilityProjectionService(f.core));
    const relationships=repository as unknown as {relationships(tx:unknown,input:{school_id:string;user_id:string;at:Date}):Promise<Array<{class_section_id:string|null}>>};
    const current=await db.transaction().execute(tx=>relationships.relationships(tx,{school_id:f.schoolId,user_id:f.learner.actor.id,at:new Date(siteDay+'T19:00:00Z')}));
    expect(current).toEqual([expect.objectContaining({class_section_id:null})]);
    const started=await db.transaction().execute(tx=>relationships.relationships(tx,{school_id:f.schoolId,user_id:f.learner.actor.id,at:new Date(addDay(siteDay,1)+'T10:00:00Z')}));
    expect(started).toEqual([expect.objectContaining({class_section_id:f.classId})]);

  },30000);
});
