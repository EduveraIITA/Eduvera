import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createTeachingSessionFixture, teachingDay } from './teaching-sessions.test-support.js';
import type { InvigilationInvitationPolicyView } from '../src/assessments/invigilation-invitation-policy.contracts.js';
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
  it('creates a physical exam, routes the actual invitation and reviews teaching conflicts by retained campus instants', async () => {
    const password=`Synthetic-Multi-Site-Exam-${randomUUID()}`;
    const f=await createTeachingSessionFixture(db,{passwordHash:await hashPassword(password)});
    const admin=app.session(),invigilator=app.session(),other=app.session();
    await admin.login(f.owner.username,password,f.schoolId);
    await invigilator.login(f.teacher.username,password,f.schoolId);
    await other.login(f.otherTeacher.username,password,f.schoolId);
    const root=`/api/v1/schools/${f.schoolId}/assessments`;
    const policyPath=`${root}/invigilation-invitations/`;
    const policy=await admin.json<InvigilationInvitationPolicyView>(policyPath);
    expect(policy.policy).toMatchObject({state:'unconfigured',revision:0});
    expect(policy.eligible_recipients).toContainEqual(expect.objectContaining({person_id:f.teacherProfile.person_id,user_id:f.teacher.id}));
    const approval={expected_revision:policy.policy.revision,enabled:true,recipient_person_ids:[f.teacherProfile.person_id],
      response_due_minutes:10080,expires_after_minutes:43200,approval_note:'Approve this invigilator for the isolated physical exam.',idempotency_key:randomUUID()};
    const configured=await admin.json(policyPath,'POST',approval);
    expect(configured).toMatchObject({policy:{state:'enabled',revision:1}});
    expect(await admin.json(policyPath,'POST',approval)).toEqual(configured);
    expect((await other.request(policyPath,'POST',approval)).status).toBe(403);
    const examPolicy=await admin.json<{revision:number}>(`${root}/exam-policy/`);
    await admin.json(`${root}/exam-policy/`,'POST',{expected_revision:examPolicy.revision,readiness_minutes_before:10080,
      attendance_close_after_minutes:60,minimum_invigilators:1,require_all_candidate_attendance:true,post_completion_marking_mode:'manual'});
    const campus=async(name:string,code:string,timezone:string)=>db.insertInto('institution_campuses').values({school_id:f.schoolId,name,code,
      timezone,campus_type:code==='UTC'?'main':'branch',created_by:f.owner.id,updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
    const examCampus=await campus('Honolulu examination site','UTC','Pacific/Honolulu');
    const honolulu=await campus('Honolulu teaching site','HNL','Pacific/Honolulu');
    const kathmandu=await campus('Kathmandu teaching site','KTM','Asia/Kathmandu');
    const space=await db.insertInto('campus_spaces').values({school_id:f.schoolId,campus_id:examCampus.id,name:'Exam hall',code:'EXAM',kind:'classroom',
      capacity:24,is_bookable:true,created_by:f.owner.id,updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
    const subject=await db.insertInto('subjects').values({school_id:f.schoolId,name:'Systems',short_name:'Systems',code:'SYSTEMS'}).returning('id').executeTakeFirstOrThrow();
    const examDay=teachingDay(f.date,1);
    const cycle=await admin.json<{id:string}>(`${root}/cycles/`,'POST',{term_id:f.termId,name:'Cross-site examination',code:'CROSS',
      starts_on:f.date,ends_on:f.date});
    const planCommand=()=>({school_id:f.schoolId,idempotency_key:randomUUID()});
    const publishLesson=async(date:string,planning_campus_id:string,starts_at:string,ends_at:string,title:string)=>{
      const draft=await admin.json<{id:string;revision:number}>('/api/v1/day-plans','POST',{...planCommand(),class_section_id:f.classId,date,planning_campus_id});
      const saved=await admin.json<{id:string;revision:number}>(`/api/v1/day-plans/${draft.id}/save`,'POST',{...planCommand(),expected_revision:draft.revision,
        reason:'Reviewed teaching arrangement.',notice:'',periods:[{period_number:1,subject_id:subject.id,starts_at,ends_at,title,slot_type:'class',
          room:'',teacher_user_id:f.teacher.id,cancelled:false,materials:[]}]});
      return admin.json(`/api/v1/day-plans/${draft.id}/publish`,'POST',{...planCommand(),expected_revision:saved.revision});
    };
    await publishLesson(f.date,honolulu.id,'22:15','22:45','Honolulu late lesson');
    const input={cycle_id:cycle.id,class_section_id:f.classId,subject_id:subject.id,title:'Cross-site systems exam',assessment_kind:'exam',
      maximum_marks:100,scheduled_at:`${examDay}T08:15:00.000Z`,duration_minutes:30,space_id:space.id,reviewed_time_zone:'Pacific/Honolulu',invigilator_user_ids:[f.teacher.id],
      examiner_user_id:f.otherTeacher.id,moderator_user_id:f.owner.id,evidence_requirement:'none'};
    expect((await admin.request(`${root}/`,'POST',{...input,reviewed_time_zone:'UTC'})).status).toBe(409);
    const created=await admin.json<Assessment&{operating_timezone:string}>(`${root}/`,'POST',input);
    expect(created.operating_timezone).toBe('Pacific/Honolulu');
    const sittingPath=`${root}/${created.id}/sitting`;
    const assignment=(await invigilator.json<{viewer_assignment:{id:string;revision:number;status:string}}>(`${sittingPath}/`)).viewer_assignment;
    expect(assignment.status).toBe('offered');
    expect(await admin.json(`${sittingPath}/readiness/`)).toMatchObject({can_schedule:false,accepted_invigilator_count:0,
      blockers:expect.arrayContaining([expect.objectContaining({code:'invigilators'})])});
    expect((await admin.request(`${root}/${created.id}/actions/schedule/`,'POST',
      {expected_revision:created.revision,idempotency_key:randomUUID()})).status).toBe(409);
    const work=await invigilator.json<{work:{items:Array<{kind:string;href:string;core_trace?:unknown}>}}>('/api/v1/workspace/');
    expect(work.work.items.filter(item=>item.kind==='offer'&&new URL(item.href,'https://thatcampus.invalid').searchParams.get('assessment')===created.id))
      .toEqual([expect.objectContaining({core_trace:{message_ids:[expect.any(String)]}})]);
    const responsePath=`${sittingPath}/invigilators/${assignment.id}/response/`;
    const response={expected_revision:assignment.revision,command_id:randomUUID(),decision:'accepted'};
    expect((await other.request(responsePath,'POST',response)).status).toBe(403);
    const accepted=await invigilator.json(responsePath,'POST',response);
    expect(await invigilator.json(responsePath,'POST',response)).toEqual(accepted);
    const readiness=()=>admin.json<{can_schedule:boolean;blockers:Array<{code:string;message:string}>}>(`${sittingPath}/readiness/`);
    await db.updateTable('institution_campuses').set({timezone:'Asia/Kathmandu'}).where('id','=',examCampus.id).execute();
    expect((await readiness()).blockers).toContainEqual(expect.objectContaining({code:'exam_window',message:expect.stringContaining('time zone changed')}));
    await db.updateTable('institution_campuses').set({timezone:'Pacific/Honolulu'}).where('id','=',examCampus.id).execute();
    const blocked=await readiness();
    expect(blocked.can_schedule).toBe(false);
    expect(blocked.blockers).toContainEqual(expect.objectContaining({code:'invigilator_timetable',message:expect.stringContaining('Pacific/Honolulu')}));
    const schedule=()=>admin.request(`${root}/${created.id}/actions/schedule/`,'POST',{expected_revision:created.revision,idempotency_key:randomUUID()});
    expect((await schedule()).status).toBe(409);
    expect((await sql<{count:number}>`SELECT count(*)::int AS count FROM assessment_sitting_candidates WHERE school_id=${f.schoolId}::uuid AND assessment_id=${created.id}::uuid`.execute(db)).rows[0]!.count).toBe(0);
    await publishLesson(f.date,honolulu.id,'22:45','23:15','Adjacent Honolulu lesson');
    await publishLesson(examDay,kathmandu.id,'08:15','08:45','Kathmandu morning lesson');
    expect(await readiness()).toMatchObject({can_schedule:true,blockers:[],accepted_invigilator_count:1});
    const scheduled=await schedule();
    expect(scheduled.ok,await scheduled.clone().text()).toBe(true);
    const calendar=await admin.json<{items:Array<{id:string;date:string;time_zone:string}>}>(`${root}/calendar/?from=${f.date}&to=${f.date}`);
    expect(calendar.items).toContainEqual(expect.objectContaining({id:created.id,date:f.date,time_zone:'Pacific/Honolulu'}));
    const display=await admin.json<{items:Array<{id:string;date:string}>}>(`${root}/calendar/?from=${examDay}&to=${examDay}&view_time_zone=UTC`);
    expect(display.items).toContainEqual(expect.objectContaining({id:created.id,date:f.date}));
    await db.updateTable('institution_campuses').set({timezone:'Asia/Kathmandu'}).where('id','=',examCampus.id).execute();
    expect(await invigilator.json(`${sittingPath}/`)).toMatchObject({time_zone:'Pacific/Honolulu',sitting:{roster_local_date:f.date}});
    expect((await sql<{timezone:string;local_date:string}>`SELECT timezone,local_date::text FROM schedule_activity_occurrences
      WHERE school_id=${f.schoolId}::uuid AND context_ref=${created.id}::uuid AND source='examination'`.execute(db)).rows[0]).toEqual({timezone:'Pacific/Honolulu',local_date:f.date});
    const ready=await invigilator.json<{sitting:{revision:number;state:string};candidates:Array<{id:string;attendance_revision:number;student_id:string}>}>(`${sittingPath}/`);
    expect(ready.sitting.state).toBe('ready');
    expect(ready.candidates).toHaveLength(2);
    const started=await invigilator.json<{sitting:{revision:number}}>(`${sittingPath}/actions/start/`,'POST',{expected_revision:ready.sitting.revision});
    const attendance=await invigilator.json<{sitting_revision:number;records:Array<{status:string}>}>(`${sittingPath}/attendance/`,'POST',
      {expected_revision:started.sitting.revision,records:ready.candidates.map(candidate=>({candidate_id:candidate.id,
        expected_revision:candidate.attendance_revision,status:'present',note:'Synthetic roll call.'}))});
    expect(attendance.records.map(row=>row.status)).toEqual(['present','present']);
    expect(await invigilator.json(`${sittingPath}/actions/complete/`,'POST',{expected_revision:attendance.sitting_revision}))
      .toMatchObject({sitting:{state:'completed'}});
    expect(await invigilator.json(`${root}/${created.id}/`)).toMatchObject({viewer_role:'invigilator',results:[],publications:[]});
    const marking=await admin.json(`${root}/${created.id}/actions/open-marking/`,'POST',{expected_revision:created.revision+1,idempotency_key:randomUUID()});
    expect(marking).toMatchObject({status:'marking'});
    expect((await sql<{as_of:string}>`SELECT academic_roster_source->>'as_of' AS as_of FROM assessment_results WHERE assessment_id=${created.id}::uuid`.execute(db)).rows)
      .toEqual([{as_of:f.date},{as_of:f.date}]);
    // Emulate the older nullable clock shape in this disposable fixture. The retained
    // occurrence remains authoritative after the site clock has changed.
    await db.updateTable('assessments').set({operating_timezone:null}).where('id','=',created.id).execute();
    expect(await invigilator.json(`${sittingPath}/`)).toMatchObject({time_zone:'Pacific/Honolulu'});
  },60000);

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

  it('uses a published class test period and roster date across the institution date boundary', async () => {
    const password = 'Synthetic-Cross-Campus-Class-Test-' + randomUUID();
    const f = await createTeachingSessionFixture(db,{passwordHash:await hashPassword(password)});
    const admin=app.session(),teacher=app.session(),unrelated=app.session();
    await admin.login(f.owner.username,password,f.schoolId);
    await teacher.login(f.teacher.username,password,f.schoolId);
    await unrelated.login(f.otherTeacher.username,password,f.schoolId);
    const date=teachingDay(f.date,2),nextDate=teachingDay(date,1),root=`/api/v1/schools/${f.schoolId}/assessments`;
    const campus=await db.insertInto('institution_campuses').values({school_id:f.schoolId,name:'Honolulu teaching site',code:'HNL',
      timezone:'Pacific/Honolulu',campus_type:'main',created_by:f.owner.id,updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
    const subject=await db.insertInto('subjects').values({school_id:f.schoolId,name:'Cross campus science',short_name:'Science',code:'SCI'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_section_staff_assignments').values({school_id:f.schoolId,class_section_id:f.classId,user_id:f.teacher.id,
      role:'subject_teacher',subject_id:subject.id,valid_from:teachingDay(f.date,-5),valid_until:nextDate,assigned_by:f.owner.id}).execute();
    await db.updateTable('enrollments').set({enrolled_on:nextDate}).where('student_id','=',f.secondLearner.id).execute();
    const cycle=await admin.json<{id:string}>(`${root}/cycles/`,'POST',{term_id:f.termId,name:'Local date cycle',code:'LOCAL',
      starts_on:date,ends_on:date});
    const planCommand=()=>({school_id:f.schoolId,idempotency_key:randomUUID()});
    const draft=await admin.json<{id:string;revision:number}>('/api/v1/day-plans','POST',{...planCommand(),class_section_id:f.classId,date,planning_campus_id:campus.id});
    const saved=await admin.json<{id:string;revision:number}>(`/api/v1/day-plans/${draft.id}/save`,'POST',{...planCommand(),expected_revision:draft.revision,
      reason:'Reviewed late teaching period.',notice:'',periods:[{period_number:1,subject_id:subject.id,starts_at:'22:00',ends_at:'23:00',
        title:'Honolulu science',slot_type:'class',room:'',teacher_user_id:f.teacher.id,cancelled:false,materials:[]}]});
    await admin.json(`/api/v1/day-plans/${draft.id}/publish`,'POST',{...planCommand(),expected_revision:saved.revision});
    // A pre-cutover draft retains its event ID. New events cannot be converted
    // to class tests to bypass the assessment owner.
    const legacyStart=`${nextDate}T08:05:00.000Z`, legacyEnd=`${nextDate}T08:10:00.000Z`;
    const eventsRoot='/api/v1/campus-events';
    const eventInput={school_id:f.schoolId,idempotency_key:randomUUID(),event_type:'workshop',subject_id:null,
      title:'Old class test draft',venue:'',starts_at:legacyStart,ends_at:legacyEnd,
      audience:{mode:'class_sections',class_section_ids:[f.classId],student_ids:[]},participation_requirement:'mandatory',
      requires_rsvp:false,requires_guardian_consent:false,payment_required:false,
      sessions:[{title:'Class test session',session_type:'general',venue:'',starts_at:legacyStart,ends_at:legacyEnd,attendance_mode:'check_in',participant_student_ids:[]}],checklist:[],staff:[]};
    const legacy=await admin.json<{id:string;revision:number;sessions:{id:string}[]}>(eventsRoot,'POST',eventInput);
    const legacySave={...eventInput,event_type:'class_test',subject_id:subject.id,expected_revision:legacy.revision,
      reviewed_time_zone:'Pacific/Honolulu',sessions:[{...eventInput.sessions[0],id:legacy.sessions[0]!.id,reviewed_time_zone:'Pacific/Honolulu'}]};
    const refused=await admin.request(`${eventsRoot}/${legacy.id}/save`,'POST',{...legacySave,idempotency_key:randomUUID()});
    expect(refused.status).toBe(400);expect(await refused.text()).toContain('Plan class tests in Assessments');
    await sql`UPDATE campus_events SET event_type='class_test',subject_id=${subject.id}::uuid,operating_timezone=NULL WHERE id=${legacy.id}::uuid`.execute(db);
    await sql`UPDATE campus_event_sessions SET operating_timezone=NULL WHERE event_id=${legacy.id}::uuid`.execute(db);
    const editedLegacy=await admin.json<{id:string;revision:number;time_zone:string}>(`${eventsRoot}/${legacy.id}/save`,'POST',{...legacySave,idempotency_key:randomUUID()});
    expect(editedLegacy).toMatchObject({id:legacy.id,time_zone:'Pacific/Honolulu'});
    const publishedLegacy=await admin.json<{id:string;revision:number;status:string}>(`${eventsRoot}/${legacy.id}/publish`,'POST',{school_id:f.schoolId,expected_revision:editedLegacy.revision,idempotency_key:randomUUID()});
    expect(publishedLegacy.status).toBe('published');
    expect((await sql<{student_id:string}>`SELECT student_id FROM campus_event_participants WHERE event_id=${legacy.id}::uuid`.execute(db)).rows).toEqual([{student_id:f.learner.id}]);
    await admin.json(`${eventsRoot}/${legacy.id}/cancel`,'POST',{school_id:f.schoolId,expected_revision:publishedLegacy.revision,idempotency_key:randomUUID(),internal_reason:'Synthetic compatibility test completed.',audience_notice:'This test event has been cancelled.'});
    const dayPath=`${root}/class-test-day/?${new URLSearchParams({class_section_id:f.classId,subject_id:subject.id,cycle_id:cycle.id,date}).toString()}`;
    expect(await teacher.json(dayPath)).toMatchObject({date,cycle_id:cycle.id,periods:[{title:'Honolulu science',date,
      starts_at:`${nextDate}T08:00:00.000Z`,ends_at:`${nextDate}T09:00:00.000Z`,time_zone:'Pacific/Honolulu'}]});
    expect((await unrelated.request(dayPath)).status).toBe(403);
    const input={cycle_id:cycle.id,class_section_id:f.classId,subject_id:subject.id,title:'Honolulu science test',assessment_kind:'class_test',
      maximum_marks:20,scheduled_at:`${nextDate}T08:00:00.000Z`,duration_minutes:30,reviewed_time_zone:'Pacific/Honolulu',
      examiner_user_id:f.teacher.id,moderator_user_id:f.owner.id,evidence_requirement:'none'};
    expect((await teacher.request(`${root}/`,'POST',{...input,reviewed_time_zone:'UTC'})).status).toBe(409);
    const created=await teacher.json<Assessment&{operating_timezone:string}>(`${root}/`,'POST',input);
    expect(created.operating_timezone).toBe('Pacific/Honolulu');
    const endpoint=`${root}/${created.id}/`;
    expect(await admin.json(endpoint)).toMatchObject({assessment:{time_zone:'Pacific/Honolulu'},roster_preview:{count:1,as_of:date}});
    const closure=await db.insertInto('school_calendar_days').values({school_id:f.schoolId,date,label:'Institution teaching closure',is_instructional:false}).returning('id').executeTakeFirstOrThrow();
    expect(await admin.json(dayPath)).toMatchObject({periods:[]});
    expect((await admin.request(endpoint+'actions/schedule/','POST',{expected_revision:created.revision})).status).toBe(400);
    await db.deleteFrom('school_calendar_days').where('id','=',closure.id).execute();
    const revisedInput={expected_revision:created.revision,scheduled_at:`${nextDate}T08:15:00.000Z`,duration_minutes:30,reviewed_time_zone:'Pacific/Honolulu'};
    expect((await admin.request(endpoint+'actions/revise-draft-time/','POST',{...revisedInput,reviewed_time_zone:'UTC'})).status).toBe(409);
    expect((await admin.request(endpoint+'actions/revise-draft-time/','POST',{...revisedInput,duration_minutes:60})).status).toBe(400);
    const revised=await admin.json<Assessment>(endpoint+'actions/revise-draft-time/','POST',revisedInput);
    expect((await teacher.request(endpoint+'actions/schedule/','POST',{expected_revision:revised.revision})).status).toBe(403);
    const scheduled=await admin.json<Assessment>(endpoint+'actions/schedule/','POST',{expected_revision:revised.revision});
    expect(scheduled.status).toBe('scheduled');
    const calendar=await admin.json<{items:Array<{id:string;date:string;time_zone:string}>}>(`${root}/calendar/?from=${date}&to=${date}`);
    expect(calendar.items).toContainEqual(expect.objectContaining({id:created.id,date,time_zone:'Pacific/Honolulu'}));
    const utcCalendar=await admin.json<{items:Array<{id:string;date:string;time_zone:string}>}>(`${root}/calendar/?from=${nextDate}&to=${nextDate}&view_time_zone=UTC`);
    expect(utcCalendar.items).toContainEqual(expect.objectContaining({id:created.id,date,time_zone:'Pacific/Honolulu'}));
    await db.updateTable('institution_campuses').set({timezone:'Asia/Kathmandu'}).where('id','=',campus.id).execute();
    await admin.json(endpoint+'actions/open-marking/','POST',{expected_revision:scheduled.revision});
    expect(await teacher.json(endpoint)).toMatchObject({assessment:{status:'marking',time_zone:'Pacific/Honolulu'},
      results:[{student_id:f.learner.id}],roster_preview:{count:1,as_of:date,frozen:true}});
  },30_000);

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
