import { createClassPracticeFixture } from './class-practice.test-support.js';
import { financeArrangementServices } from './finance-arrangements.test-support.js';
import { RequestsService } from '../src/requests/requests.service.js';
import { randomUUID } from 'node:crypto';
import { ensureFixtureGuardianProfile } from './fixture-guardian-profile.test-support.js';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as appConfig from '../src/config.js';
import type { AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { TeacherFeedbackService } from '../src/teacher-feedback/teacher-feedback.service.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
const pool=new Pool({connectionString:isolated?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):'postgresql://invalid.invalid/unused',max:2});
const suite=isolated?describe:describe.skip;
suite('teacher feedback institution, eligibility and lifecycle boundaries',()=>{
  let db:DatabaseService,service:TeacherFeedbackService,admin:AuthUser,teacher:AuthUser,outsider:AuthUser,parent:AuthUser;
  let school:string,otherSchool:string,classId:string,otherClass:string,studentId:string,campaignId:string;
  const students:AuthUser[]=[];
  async function row(query:string,args:unknown[]=[]){return (await pool.query(query,args)).rows[0];}
  async function account(role:string):Promise<AuthUser>{const key=randomUUID();return {...await row("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Feedback',$3,$4) RETURNING *",[key,key+'@example.test',role,role]),active_school_id:school};}
  async function eventAuthorized(candidate:string,id=campaignId){return (await row("SELECT event_user_is_authorized($1::uuid,'teacher_feedback.updated',jsonb_build_object('campaign_id',$2::text),$3::uuid) AS value",[school,id,candidate])).value as boolean;}
  const input=()=>({teacher_user_id:teacher.id,class_section_id:classId,title:'Teacher check-in',audience:'students',parameters:['Punctuality','Clarity'],closes_at:new Date(Date.now()+86400000).toISOString()});
  beforeAll(async()=>{
    db=new DatabaseService();service=new TeacherFeedbackService(db,new SchoolEventService(db));
    school=(await row("INSERT INTO schools(name,code) VALUES('Feedback School',$1) RETURNING id",[randomUUID().slice(0,20)])).id;
    otherSchool=(await row("INSERT INTO schools(name,code) VALUES('Other School',$1) RETURNING id",[randomUUID().slice(0,20)])).id;
    admin=await account('admin');teacher=await account('staff');outsider=await account('student');parent=await account('parent');
    await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$5,'admin'),($2,$5,'staff'),($3,$5,'student'),($4,$5,'guardian')",[admin.id,teacher.id,outsider.id,parent.id,school]);
    classId=(await row("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2026-27','7','A') RETURNING id",[school])).id;
    otherClass=(await row("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2026-27','7','A') RETURNING id",[otherSchool])).id;
    const term=(await row("INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on) VALUES($1,'2026-27','Feedback term',current_date-30,current_date+30) RETURNING id",[school])).id;
    for(let i=0;i<6;i++){
      const user=await account('student');students.push(user);await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'student')",[user.id,school]);
      const person=(await row("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Student',$2) RETURNING id",[school,String(i)])).id;
      const id=(await row("INSERT INTO students(school_id,person_id,user_id,admission_number) VALUES($1,$2,$3,$4) RETURNING id",[school,person,user.id,'FB-'+i])).id;
      if(i===0)studentId=id;
      await pool.query("INSERT INTO enrollments(student_id,class_section_id,term_id,roll_number,enrolled_on) VALUES($1,$2,$3,$4,current_date-10)",[id,classId,term,i+1]);
    }
    const guardian=(await row('INSERT INTO parents(user_id) VALUES($1) RETURNING id',[parent.id])).id;
    await ensureFixtureGuardianProfile(pool,{schoolId:school,guardianId:guardian,firstName:parent.first_name,lastName:parent.last_name});
    await pool.query("INSERT INTO guardian_relationships(guardian_id,student_id,relationship) VALUES($1,$2,'guardian')",[guardian,studentId]);
    campaignId=(await service.create(admin,school,input())).id;
  });
  afterAll(async()=>{await db?.destroy();await pool.end();});
  it('uses the current class campus date consistently for feedback, guardian Work and realtime eligibility', async () => {
    const fixture = await createClassPracticeFixture(db, { namedCalendar: true });
    const localDate = (zone:string) => new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const easternDate=localDate('Pacific/Kiritimati'), westernDate=localDate('Pacific/Honolulu');
    expect(easternDate).not.toBe(westernDate);
    await db.updateTable('schools').set({timezone:'Pacific/Honolulu'}).where('id','=',fixture.schoolId).execute();
    const campus = await db.insertInto('institution_campuses').values({school_id:fixture.schoolId,name:'Eastern teaching site',code:'EAST',campus_type:'branch',timezone:'Pacific/Kiritimati',created_by:fixture.owner.id,updated_by:fixture.owner.id}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_campus_placements').values({school_id:fixture.schoolId,class_section_id:fixture.classId,campus_id:campus.id,effective_from:easternDate,assigned_by:fixture.owner.id}).execute();
    await db.updateTable('enrollments').set({enrolled_on:easternDate}).where('student_id','=',fixture.learner.id).execute();
    const feedback = new TeacherFeedbackService(db,fixture.events);
    const secondCalendar=await db.insertInto('academic_calendars').values({school_id:fixture.schoolId,name:'Independent intake'}).returning('id').executeTakeFirstOrThrow();
    const secondClass=await db.insertInto('class_sections').values({school_id:fixture.schoolId,calendar_id:secondCalendar.id,grade:'7',section:'A',academic_year:'2026-27'}).returning('id').executeTakeFirstOrThrow();
    const choices=(await feedback.workspace(fixture.owner,fixture.schoolId)).classes;
    expect(choices).toContainEqual(expect.objectContaining({id:fixture.classId,calendar_name:'Class teaching calendar'}));
    expect(choices).toContainEqual(expect.objectContaining({id:secondClass.id,calendar_name:'Independent intake'}));
    const base={teacher_user_id:fixture.teacher.id,class_section_id:fixture.classId,title:'Regional check-in',parameters:['Clarity'],closes_at:new Date(Date.now()+86400000).toISOString()};
    const learnerCampaign=await feedback.create(fixture.owner,fixture.schoolId,{...base,audience:'students'});
    const familyCampaign=await feedback.create(fixture.owner,fixture.schoolId,{...base,audience:'parents'});
    expect((await feedback.pending(fixture.learner.actor,fixture.schoolId)).campaigns.map(c=>c.id)).toContain(learnerCampaign.id);
    expect((await feedback.pending(fixture.guardian,fixture.schoolId)).campaigns.map(c=>c.id)).toContain(familyCampaign.id);
    const request = await new RequestsService(db,undefined,undefined,financeArrangementServices(db).reads).inbox(fixture.guardian,{portal:'parent',student_id:fixture.learner.id});
    expect(request.items.find(item=>item.kind==='teacher_feedback'&&item.source_id===familyCampaign.id)).toBeDefined();
    for(const [candidate,campaign] of [[fixture.learner.actor.id,learnerCampaign.id],[fixture.guardian.id,familyCampaign.id]]){
      const authorized=await row("SELECT event_user_is_authorized($1::uuid,'teacher_feedback.updated',jsonb_build_object('campaign_id',$2::text),$3::uuid) AS value",[fixture.schoolId,campaign,candidate]);
      expect(authorized.value).toBe(true);
      const audience=await row('SELECT audience_user_ids FROM event_outbox WHERE school_id=$1 AND idempotency_key=$2',[fixture.schoolId,`teacher-feedback:${campaign}:campaign-created`]);
      expect(audience.audience_user_ids).toContain(candidate);
    }
    expect(await feedback.submit(fixture.learner.actor,fixture.schoolId,learnerCampaign.id,{ratings:{Clarity:'high'}})).toEqual({submitted:true});
    await db.updateTable('institution_campuses').set({timezone:'Pacific/Honolulu'}).where('id','=',campus.id).execute();
    expect((await feedback.pending(fixture.guardian,fixture.schoolId)).campaigns.map(c=>c.id)).not.toContain(familyCampaign.id);
    expect((await new RequestsService(db,undefined,undefined,financeArrangementServices(db).reads).inbox(fixture.guardian,{portal:'parent',student_id:fixture.learner.id})).items.some(item=>item.kind==='teacher_feedback'&&item.source_id===familyCampaign.id)).toBe(false);
    expect((await row("SELECT event_user_is_authorized($1::uuid,'teacher_feedback.updated',jsonb_build_object('campaign_id',$2::text),$3::uuid) AS value",[fixture.schoolId,familyCampaign.id,fixture.guardian.id])).value).toBe(false);
    await expect(feedback.submit(fixture.guardian,fixture.schoolId,familyCampaign.id,{ratings:{Clarity:'high'}})).rejects.toThrow(/not assigned/);
  });
  it('labels an unnamed signed-in teacher without exposing their email to respondents', async () => {
    await pool.query("UPDATE users SET first_name='',last_name='' WHERE id=$1", [admin.id]);
    try {
      const workspace = await service.workspace(admin, school);
      expect(workspace.teachers).toContainEqual({ id: admin.id, name: admin.email });
      const created = await service.create(admin, school, { ...input(), teacher_user_id: admin.id });
      const learner = await service.pending(students[0]!, school);
      expect(learner.campaigns).toContainEqual(expect.objectContaining({ id: created.id, teacher_name: 'Campus teacher' }));
      expect(JSON.stringify(learner)).not.toContain(admin.email);
      await service.close(admin, school, created.id);
    } finally {
      await pool.query('UPDATE users SET first_name=$2,last_name=$3 WHERE id=$1', [admin.id, admin.first_name, admin.last_name]);
    }
  });
  it('publishes confidential feedback about an exact active teacher without creating a login', async () => {
    const makePerson = async (tenant: string, name: string) => (await row(
      'INSERT INTO school_people(school_id,first_name) VALUES($1,$2) RETURNING id', [tenant,name])).id as string;
    const person = await makePerson(school,'Priya');
    const passive = await makePerson(school,'Office worker');
    const foreign = await makePerson(otherSchool,'Foreign teacher');
    for (const [id, kind] of [[person,'teaching'],[passive,'non_teaching']]) {
      await pool.query(`INSERT INTO staff_profiles(school_id,person_id,staff_code,staff_kind,designation,employment_type,status,created_by,updated_by)
        VALUES($1,$2,$3,$4,'Synthetic worker','full_time','active',$5,$5)`, [school,id,randomUUID(),kind,admin.id]);
    }
    expect((await service.workspace(admin,school)).offline_teachers).toEqual([{id:person,name:'Priya'}]);
    const {teacher_user_id, ...draft} = input();
    await expect(service.create(admin,school,{...draft,teacher_person_id:passive})).rejects.toThrow(/belong/);
    await expect(service.create(admin,school,{...draft,teacher_person_id:foreign})).rejects.toThrow(/belong/);
    await expect(service.create(admin,school,{...draft,teacher_user_id,teacher_person_id:person})).rejects.toThrow(/Choose a teacher/);
    const {id} = await service.create(admin,school,{...draft,teacher_person_id:person});
    expect(await row('SELECT teacher_person_id,teacher_user_id FROM teacher_feedback_campaigns WHERE id=$1',[id]))
      .toEqual({teacher_person_id:person,teacher_user_id:null});
    expect((await service.pending(students[0]!,school)).campaigns).toContainEqual(expect.objectContaining({id,teacher_name:'Priya'}));
    expect((await service.pending(outsider,school)).campaigns.some(campaign=>campaign.id===id)).toBe(false);
    await expect(eventAuthorized(students[0]!.id,id)).resolves.toBe(true);
    await expect(eventAuthorized(outsider.id,id)).resolves.toBe(false);
    await expect(service.submit(students[0]!,school,id,{ratings:{Punctuality:'high',Clarity:'high'}})).resolves.toEqual({submitted:true});
    await service.close(admin,school,id);
    expect(await service.results(admin,school,id)).toMatchObject({response_count:1,available:false,parameters:[]});
  });
  it('emits a content-free campaign event only to active administrators and eligible respondents',async()=>{
    const event=await row("SELECT event_type,aggregate_type,aggregate_id,audience_user_ids,payload,notification_user_ids FROM event_outbox WHERE school_id=$1 AND idempotency_key=$2",[school,`teacher-feedback:${campaignId}:campaign-created`]);
    expect(event).toMatchObject({event_type:'teacher_feedback.updated',aggregate_type:'teacher_feedback_campaign',aggregate_id:campaignId,notification_user_ids:[],payload:{campaign_id:campaignId,change_kind:'campaign_created'}});
    expect(new Set(event.audience_user_ids)).toEqual(new Set([admin.id,...students.map(user=>user.id)]));
    expect(event.audience_user_ids).not.toContain(teacher.id);
    expect(event.audience_user_ids).not.toContain(outsider.id);
    expect(event.audience_user_ids).not.toContain(parent.id);
    expect(JSON.stringify(event.payload)).not.toMatch(/ratings|parameters|title/i);
    await expect(eventAuthorized(admin.id)).resolves.toBe(true);
    await expect(eventAuthorized(students[0]!.id)).resolves.toBe(true);
    await expect(eventAuthorized(outsider.id)).resolves.toBe(false);
    await expect(eventAuthorized(parent.id)).resolves.toBe(false);
    await pool.query("UPDATE enrollments SET is_active=false,inactive_from=current_date,exit_kind='withdrawn',exit_reason='Feedback eligibility boundary',ended_by=$2,ended_at=now() WHERE student_id=$1",[studentId,admin.id]);
    try { await expect(eventAuthorized(students[0]!.id)).resolves.toBe(false); }
    finally { await pool.query('UPDATE enrollments SET is_active=true,inactive_from=NULL,exit_kind=NULL,exit_reason=NULL,ended_by=NULL,ended_at=NULL WHERE student_id=$1',[studentId]); }
  });
  it('restricts creation and results to active administrators in the selected institution',async()=>{
    await expect(service.create(teacher,school,input())).rejects.toThrow(/Principal/);
    await expect(service.results(students[0]!,school,campaignId)).rejects.toThrow(/Principal/);
    await expect(service.workspace(admin,otherSchool)).rejects.toThrow(/institution/);
    await expect(service.create(admin,school,{...input(),class_section_id:otherClass})).rejects.toThrow(/belong/);
    await expect(service.create(admin,school,{...input(),closes_at:new Date(Date.now()-1000).toISOString()})).rejects.toThrow(/future/);
  });
  it('lists only current eligible recipients and rejects unrelated and malformed responses',async()=>{
    expect((await service.pending(students[0]!,school)).campaigns.map(c=>c.id)).toContain(campaignId);
    expect((await service.pending(outsider,school)).campaigns).toEqual([]);
    expect((await service.pending(parent,school)).campaigns).toEqual([]);
    await expect(service.submit(outsider,school,campaignId,{ratings:{Punctuality:'high',Clarity:'high'}})).rejects.toThrow(/not assigned/);
    await expect(service.submit(students[0]!,school,campaignId,{ratings:{Punctuality:'high'}})).rejects.toThrow(/every parameter/);
  });
  it('serializes concurrent submissions, hides open results and locks responses after closing',async()=>{
    const payload={ratings:{Punctuality:'low',Clarity:'na'}};
    const attempts=await Promise.allSettled([service.submit(students[0]!,school,campaignId,payload),service.submit(students[0]!,school,campaignId,payload)]);
    expect(attempts.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    for(const user of students.slice(1,5))await service.submit(user,school,campaignId,{ratings:{Punctuality:'high',Clarity:'high'}});
    const responseEvents=await pool.query("SELECT audience_user_ids,payload FROM event_outbox WHERE school_id=$1 AND aggregate_id=$2 AND event_type='teacher_feedback.updated' AND payload->>'change_kind'='response_submitted'",[school,campaignId]);
    expect(responseEvents.rows).toHaveLength(5);
    for(const respondent of students.slice(0,5))expect(responseEvents.rows).toContainEqual(expect.objectContaining({audience_user_ids:expect.arrayContaining([admin.id,respondent.id])}));
    expect(responseEvents.rows.every(event=>event.audience_user_ids.length===2)).toBe(true);
    expect(JSON.stringify(responseEvents.rows)).not.toMatch(/ratings|Punctuality|Clarity|low|high/i);
    await expect(eventAuthorized(students[0]!.id)).resolves.toBe(true);
    expect(await service.results(admin,school,campaignId)).toMatchObject({available:false,response_count:5,parameters:[]});
    await service.close(admin,school,campaignId);
    const closedEvent=await row("SELECT audience_user_ids,payload FROM event_outbox WHERE school_id=$1 AND idempotency_key=$2",[school,`teacher-feedback:${campaignId}:campaign-closed`]);
    expect(closedEvent.payload).toMatchObject({campaign_id:campaignId,change_kind:'campaign_closed'});
    expect(new Set(closedEvent.audience_user_ids)).toEqual(new Set([admin.id,students[5]!.id]));
    const results=await service.results(admin,school,campaignId);
    expect(results.available).toBe(true);expect(results.history).toEqual([]);expect(results.activity.reduce((sum,day)=>sum+day.count,0)).toBe(5);expect(results.parameters[0]).toMatchObject({counts:{low:1,high:4,okay:0,na:0},signal:'strength'});
    expect(results.parameters[1]).toMatchObject({counts:null,signal:'insufficient'});
    expect(JSON.stringify(results)).not.toContain(students[0]!.id);
    await expect(service.submit(students[5]!,school,campaignId,payload)).rejects.toThrow(/closed/);
    expect((await service.pending(students[0]!,school)).campaigns).toEqual([]);
  });
  it('supports parent campaigns and rechecks current guardian relationships',async()=>{
    const id=(await service.create(admin,school,{...input(),audience:'parents'})).id;
    const createdEvent=await row("SELECT audience_user_ids FROM event_outbox WHERE school_id=$1 AND idempotency_key=$2",[school,`teacher-feedback:${id}:campaign-created`]);
    expect(new Set(createdEvent.audience_user_ids)).toEqual(new Set([admin.id,parent.id]));
    await expect(eventAuthorized(parent.id,id)).resolves.toBe(true);
    expect((await service.pending(parent,school)).campaigns.map(c=>c.id)).toContain(id);
    await service.submit(parent,school,id,{ratings:{Punctuality:'na',Clarity:'okay'}});
    const submittedEvent=await row("SELECT audience_user_ids,payload FROM event_outbox WHERE school_id=$1 AND aggregate_id=$2 AND payload->>'change_kind'='response_submitted'",[school,id]);
    expect(new Set(submittedEvent.audience_user_ids)).toEqual(new Set([admin.id,parent.id]));
    await service.close(admin,school,id);
    const closedEvent=await row("SELECT audience_user_ids FROM event_outbox WHERE school_id=$1 AND idempotency_key=$2",[school,`teacher-feedback:${id}:campaign-closed`]);
    expect(closedEvent.audience_user_ids).toEqual([admin.id]);
    expect(await service.results(admin,school,id)).toMatchObject({available:false,response_count:1});
    const second=(await service.create(admin,school,{...input(),audience:'parents'})).id;
    await pool.query('DELETE FROM guardian_relationships WHERE student_id=$1',[studentId]);
    await expect(eventAuthorized(parent.id,second)).resolves.toBe(false);
    await expect(service.submit(parent,school,second,{ratings:{Punctuality:'high',Clarity:'high'}})).rejects.toThrow(/not assigned/);
  });
  it('compares only complete closed rounds with the same teacher, class, audience and questions',async()=>{
    async function fixture(overrides:Record<string,unknown>={},rating='high',close=true){
      const data={...input(),...overrides};const id=(await service.create(admin,school,data)).id;
      for(const [index,user] of students.entries()){
        const ratings=Object.fromEntries(data.parameters.map(parameter=>[parameter,rating==='partial'&&parameter==='Clarity'&&index<2?'na':rating==='mixed'&&index<3?'low':'high']));
        if(rating==='na')for(const parameter of data.parameters)ratings[parameter]='na';
        await pool.query('INSERT INTO teacher_feedback_responses(school_id,campaign_id,respondent_user_id,ratings) VALUES($1,$2,$3,$4)',[school,id,user.id,JSON.stringify(ratings)]);
      }
      if(close)await service.close(admin,school,id);return id;
    }
    await fixture({},'partial');
    await fixture({},'na');
    await fixture({audience:'parents'});
    await fixture({parameters:['Different question']});
    const colleague=await account('staff');
    await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'staff')",[colleague.id,school]);
    await fixture({teacher_user_id:colleague.id});
    const otherLocalClass=(await row("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2026-27','7','B') RETURNING id",[school])).id;
    await fixture({class_section_id:otherLocalClass});
    const earlier=await fixture({parameters:['Clarity','Punctuality']});
    const open=await fixture({},'high',false);
    const current=await fixture({},'mixed');
    // Later closures must not change the historical view for an older round.
    const future=await fixture();
    const results=await service.results(admin,school,current);
    expect(results.history.map(r=>r.id)).toEqual([earlier,current]);
    expect(results.history[0]).toMatchObject({response_count:6,rated_count:12,high_percent:100});
    expect(results.history[1]).toMatchObject({response_count:6,rated_count:12,high_percent:50});
    expect(results.activity.reduce((sum,day)=>sum+day.count,0)).toBe(6);
    expect(JSON.stringify(results.history)).not.toContain(future);
    expect((await service.results(admin,school,open)).history).toEqual([]);
  });
  it('unlocks one open demo response while keeping ordinary administrators protected',async()=>{
    const configured = appConfig.config();
    const config = vi.spyOn(appConfig, 'config').mockReturnValue({ ...configured, DEMO_MODE: true });
    let demo=await row("SELECT u.*,s.id AS active_school_id FROM users u JOIN school_memberships m ON m.user_id=u.id AND m.role='admin' JOIN schools s ON s.id=m.school_id WHERE u.username='meera.principal' AND s.code='cis'") as AuthUser | undefined;
    const seeded = Boolean(demo);
    if (!demo) {
      const record = await row("INSERT INTO schools(name,code) VALUES('Isolated feedback sample','cis') RETURNING id");
      const actor = await row("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES('meera.principal','meera.kapoor@example.test','x','Sample','Principal','admin') RETURNING *");
      await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'admin')", [actor.id,record.id]);
      await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2026-27','7','A')",[record.id]);
      demo={...actor,active_school_id:record.id};
    }
    if (!demo?.active_school_id) throw new Error('The isolated demo fixture could not be established.');
    const demoSchool=demo.active_school_id;
    try {
      const classroom=await row('SELECT id FROM class_sections WHERE school_id=$1 LIMIT 1',[demoSchool]);
      const id=(await service.create(demo,demoSchool,{...input(),teacher_user_id:demo.id,class_section_id:classroom.id})).id;
      expect(await service.results(demo,demoSchool,id)).toMatchObject({available:false,demo_preview:true,minimum_responses:1});
      await pool.query('INSERT INTO teacher_feedback_responses(school_id,campaign_id,respondent_user_id,ratings) VALUES($1,$2,$3,$4)',[demoSchool,id,students[0]!.id,JSON.stringify({Punctuality:'high',Clarity:'na'})]);
      const preview=await service.results(demo,demoSchool,id);
      expect(preview).toMatchObject({available:true,demo_preview:true,response_count:1,minimum_responses:1,history:[]});
      expect(preview.parameters[0]).toMatchObject({counts:{high:1},signal:'strength'});
      expect(preview.parameters[1]).toMatchObject({counts:null,signal:'insufficient'});
      await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'admin')",[admin.id,demoSchool]);
      const regular={...admin,active_school_id:demoSchool};
      expect(await service.results(regular,demoSchool,id)).toMatchObject({available:false,demo_preview:false,minimum_responses:5,parameters:[]});
      await service.close(demo,demoSchool,id);
      expect(await service.results(regular,demoSchool,id)).toMatchObject({available:false,parameters:[]});
    } finally {
      config.mockRestore();
      if (!seeded) {
        const suffix = randomUUID().slice(0, 8);
        await pool.query('UPDATE schools SET code=$2 WHERE id=$1', [demoSchool, `retired-demo-${suffix}`]);
        await pool.query('UPDATE users SET username=$2,email=$3 WHERE id=$1', [demo.id, `retired-demo-${suffix}`, `retired-demo-${suffix}@example.test`]);
      }
    }
  });
  it('rejects expired requests and revoked memberships',async()=>{
    const id=(await service.create(admin,school,input())).id;
    await pool.query("UPDATE teacher_feedback_campaigns SET created_at=now()-interval '2 days',closes_at=now()-interval '1 day' WHERE id=$1",[id]);
    await expect(service.submit(students[0]!,school,id,{ratings:{Punctuality:'high',Clarity:'high'}})).rejects.toThrow(/closed/);
    await pool.query('UPDATE school_memberships SET is_active=false WHERE user_id=$1',[admin.id]);
    await expect(service.workspace(admin,school)).rejects.toThrow(/Principal/);
  });
});
