import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { ResponsibilityProjectionService } from "../src/campus-model-core/responsibility-projection.service.js";
import { WorkspaceRepository } from "../src/workspace/workspace.repository.js";
import { runWorkspaceReadAuthority } from "../src/campus-model-core/workspace-read-authority.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AssessmentModelBridgeService } from "../src/assessments/assessment-model-bridge.service.js";
import type { AssessmentInvigilationOfferBridgeService } from "../src/assessments/assessment-invigilation-offer-bridge.service.js";
import { AssessmentsController } from "../src/assessments/assessments.controller.js";
import { ExamOperationsService } from "../src/assessments/exam-operations.service.js";
import { AssessmentsService } from "../src/assessments/assessments.service.js";
import type { CampusModelCorePort } from "../src/campus-model-core/campus-model-core.port.js";
import type { AuthenticatedRequest, AuthUser } from "../src/common/request.js";
import { DatabaseService } from "../src/database/database.service.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { ownedParticipationTestServices } from './owned-participation.test-support.js';
import { linkFixtureStaffIdentity } from './fixture-human-identity.test-support.js';

const isolated=process.env.TEST_DATABASE_ISOLATED==="true";
const databaseUrl=isolated?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):"postgresql://invalid.invalid/unused";
const pool=new Pool({connectionString:databaseUrl,max:2});
const suite=isolated?describe:describe.skip;
const day=(value:Date)=>value.toISOString().slice(0,10);

suite("offline assessment and result lifecycle",()=>{
  let database:DatabaseService;let service:AssessmentsService;let examOperations:ExamOperationsService;let schoolId:string;let termId:string;let classId:string;let subjectId:string;let studentId:string;let spaceId:string;
  let admin:AuthUser;let examiner:AuthUser;let moderator:AuthUser;let guardian:AuthUser;let assessmentId:string;
  const invitationStatus=vi.fn().mockResolvedValue({state:'current',can_respond:true,message:'Current invitation',recovery:null,setup_href:'/areas/assessments/manage'});
  const user=(row:any):AuthUser=>({...row,is_active:true,active_school_id:schoolId});

  beforeAll(async()=>{
    database=new DatabaseService();const events=new SchoolEventService(database);const bridge=new AssessmentModelBridgeService({recordAcceptedChange:vi.fn().mockResolvedValue({})} as unknown as CampusModelCorePort);
    const invigilationOffers={publishOffer:vi.fn().mockResolvedValue({}),cancelOpenOffer:vi.fn().mockResolvedValue(null),retainedResponseCommand:vi.fn().mockResolvedValue(null),currentResponseBinding:vi.fn().mockImplementation((_transaction,input)=>Promise.resolve({binding_id:randomUUID(),message_id:randomUUID(),correlation_id:randomUUID(),source_assignment_revision:input.assignment_revision,selected_user_id:input.selected_user_id,behaviour_version_id:randomUUID(),subscription_id:randomUUID(),response_due_at:new Date(Date.now()+3_600_000).toISOString(),expires_at:new Date(Date.now()+7_200_000).toISOString()})),recordResponse:vi.fn().mockResolvedValue({})} as unknown as AssessmentInvigilationOfferBridgeService;
    Object.assign(invigilationOffers,{invitationStatus});
    const participation=ownedParticipationTestServices(database);
    examOperations=new ExamOperationsService(database,events,bridge,invigilationOffers,participation.bridge,participation.authorities,
      participation.core,participation.core,participation.footprints,participation.planning);service=new AssessmentsService(database,events,examOperations,participation.core,participation.core,participation.planning,participation.core);const suffix=randomUUID();
    await pool.query(`INSERT INTO institution_capability_packs(code,label,description,institution_kinds,cohort_label,learner_label,default_subject_names,requires_staff)
      VALUES('india_school_core','Indian school core','Test capability pack',ARRAY['school'],'Class','Student',ARRAY['English'],true) ON CONFLICT DO NOTHING`);
    const users=(await pool.query(`INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES
      ($1,$2,'x','Admin','One','admin'),($3,$4,'x','Examiner','One','staff'),($5,$6,'x','Moderator','One','staff'),($7,$8,'x','Guardian','One','parent') RETURNING *`,[
      `assessment.admin.${suffix}`,`assessment.admin.${suffix}@example.test`,`assessment.examiner.${suffix}`,`assessment.examiner.${suffix}@example.test`,`assessment.moderator.${suffix}`,`assessment.moderator.${suffix}@example.test`,`assessment.guardian.${suffix}`,`assessment.guardian.${suffix}@example.test`
    ])).rows;
    const school=(await pool.query("INSERT INTO schools(name,code) VALUES('Assessment Test',$1) RETURNING id",[`assess-${suffix.slice(0,12)}`])).rows[0];schoolId=school.id;
    const mappedUsers=users.map(user);
    admin=mappedUsers[0]!;examiner=mappedUsers[1]!;moderator=mappedUsers[2]!;guardian=mappedUsers[3]!;
    await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$5,'admin'),($2,$5,'staff'),($3,$5,'staff'),($4,$5,'guardian')",[admin.id,examiner.id,moderator.id,guardian.id,schoolId]);
    for(const person of [admin,examiner,moderator]) await linkFixtureStaffIdentity(database,
      {school_id:schoolId,user_id:person.id,owner_user_id:admin.id,teaching:person.id!==admin.id});
    const assessmentProfile=(await pool.query("INSERT INTO school_custom_roles(school_id,name,description,created_by) VALUES($1,'Assessment staff','Eligible for examiner and moderation assignments',$2) RETURNING id",[schoolId,admin.id])).rows[0].id;
    await pool.query(`INSERT INTO school_custom_role_duties(school_id,role_id,responsibility_type_id)
      SELECT $1,$2,id FROM staff_responsibility_types WHERE school_id=$1 AND code IN ('internal_examiner','exam_in_charge')`,[schoolId,assessmentProfile]);
    await pool.query(`INSERT INTO school_custom_role_assignments(school_id,user_id,role_id,assigned_by,is_primary)
      VALUES($1,$2,$4,$5,true),($1,$3,$4,$5,true)`,[schoolId,examiner.id,moderator.id,assessmentProfile,admin.id]);
    const today=new Date();const yesterday=new Date(today.getTime()-86400000);const later=new Date(today.getTime()+30*86400000);
    termId=(await pool.query("INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on) VALUES($1,'current','Term 1',$2,$3) RETURNING id",[schoolId,day(yesterday),day(later)])).rows[0].id;
    classId=(await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'current','7','A') RETURNING id",[schoolId])).rows[0].id;
    subjectId=(await pool.query("INSERT INTO subjects(school_id,code,name,short_name) VALUES($1,'ENG','English','English') RETURNING id",[schoolId])).rows[0].id;
    await pool.query(`INSERT INTO class_section_staff_assignments(school_id,class_section_id,user_id,role,subject_id,valid_from,valid_until,assigned_by)
      VALUES($1,$2,$3,'subject_teacher',$4,$5,$6,$7)`,[schoolId,classId,examiner.id,subjectId,day(yesterday),day(later),admin.id]);
    const person=(await pool.query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Learner','One') RETURNING id",[schoolId])).rows[0];
    studentId=(await pool.query("INSERT INTO students(school_id,person_id,admission_number) VALUES($1,$2,'A-001') RETURNING id",[schoolId,person.id])).rows[0].id;
    await pool.query("INSERT INTO enrollments(student_id,class_section_id,term_id,roll_number,enrolled_on) VALUES($1,$2,$3,1,$4)",[studentId,classId,termId,day(yesterday)]);
    const campusId=(await pool.query("INSERT INTO institution_campuses(school_id,name,code,campus_type,is_primary,created_by,updated_by) VALUES($1,'Main campus','MAIN','main',true,$2,$2) RETURNING id",[schoolId,admin.id])).rows[0].id;
    spaceId=(await pool.query("INSERT INTO campus_spaces(school_id,campus_id,name,code,kind,capacity,created_by,updated_by) VALUES($1,$2,'Exam hall','EXAM-HALL','auditorium',50,$3,$3) RETURNING id",[schoolId,campusId,admin.id])).rows[0].id;
    const parentId=(await pool.query("INSERT INTO parents(user_id) VALUES($1) RETURNING id",[guardian.id])).rows[0].id;
    const guardianPerson=(await pool.query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Guardian','One') RETURNING id",[schoolId])).rows[0].id;
    await pool.query("INSERT INTO guardian_school_profiles(school_id,guardian_id,person_id) VALUES($1,$2,$3)",[schoolId,parentId,guardianPerson]);
    await pool.query("INSERT INTO guardian_relationships(school_id,guardian_id,student_id,relationship,is_primary) VALUES($1,$2,$3,'guardian',true)",[schoolId,parentId,studentId]);
    await database.transaction().execute(tx=>new CampusModelCoreService(database).linkAccountEndpoint(tx,{
      school_id:schoolId,person_id:guardianPerson,user_id:guardian.id,actor_user_id:admin.id,effective_from:new Date(Date.now()-86400000).toISOString(),
      effective_until:null,source_domain:"people",source_record_id:parentId,source_revision:1,metadata:{fixture:"current_guardian"},
    }));
  });

  afterAll(async()=>{
    // Unique disposable fixtures retain their accepted shared command and
    // decision history. Never bypass append-only records/read projections.
    await database?.destroy();await pool.end();
  });

  it("edits and archives an unused assessment cycle with a durable command",async()=>{
    const now=new Date();
    const cycle=await service.createCycle(admin,schoolId,{term_id:termId,name:"Edit cycle",code:"EDCYCLE",starts_on:day(now),ends_on:day(new Date(now.getTime()+86400000))});
    const update={action:"edit",expected_revision:cycle.revision,command_id:randomUUID(),name:"Updated cycle",code:"EDCYCLE",starts_on:day(now),ends_on:day(new Date(now.getTime()+86400000)),result_label:"Progress"};
    const edited=await service.updateCycle(admin,schoolId,cycle.id,update);
    expect(edited).toMatchObject({name:"Updated cycle",revision:cycle.revision+1});
    expect(await service.updateCycle(admin,schoolId,cycle.id,update)).toMatchObject({name:"Updated cycle",revision:cycle.revision+1});
    const archived=await service.updateCycle(admin,schoolId,cycle.id,{action:"archive",expected_revision:cycle.revision+1,command_id:randomUUID(),reason:"Unused cycle"});
    expect(archived).toMatchObject({status:"archived",revision:cycle.revision+2});
  });

  it("changes unpublished assessment details and a future scheduled assessment before cancellation",async()=>{
    const now=new Date(), start=new Date(now.getTime()+86400000), next=new Date(now.getTime()+2*86400000);
    const cycle=await service.createCycle(admin,schoolId,{term_id:termId,name:"Amend assessment",code:"AMEND",starts_on:day(now),ends_on:day(new Date(now.getTime()+3*86400000))});
    const assessment=await service.createAssessment(admin,schoolId,{cycle_id:cycle.id,class_section_id:classId,subject_id:subjectId,title:"Draft assignment",assessment_kind:"assignment",maximum_marks:20,scheduled_at:start.toISOString(),duration_minutes:30,examiner_user_id:examiner.id,moderator_user_id:moderator.id});
    const revised=await service.action(admin,schoolId,assessment.id,"revise-draft-details",{expected_revision:assessment.revision,idempotency_key:randomUUID(),draft_details:{title:"Updated assignment",maximum_marks:25,grading_policy_id:null,instructions:"Updated instructions"}});
    expect(revised).toMatchObject({title:"Updated assignment"});
    const scheduled=await service.action(admin,schoolId,assessment.id,"schedule",{expected_revision:revised.revision});
    const moved=await service.action(admin,schoolId,assessment.id,"revise-scheduled-time",{expected_revision:scheduled.revision,idempotency_key:randomUUID(),scheduled_at:next.toISOString(),duration_minutes:40,note:"Room changed"});
    expect(moved).toMatchObject({status:"scheduled",duration_minutes:40});
    expect(await service.action(admin,schoolId,assessment.id,"cancel",{expected_revision:moved.revision,note:"Cancelled assignment"})).toMatchObject({status:"cancelled"});
  });

  it("rejects a class from another academic year before creating an assessment",async()=>{
    const now=new Date();
    const cycle=await service.createCycle(admin,schoolId,{term_id:termId,name:"Cohort boundary",code:"COHORT",starts_on:day(now),ends_on:day(new Date(now.getTime()+86400000))});
    const future=(await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'next','7','A') RETURNING id",[schoolId])).rows[0];
    await expect(service.createAssessment(admin,schoolId,{cycle_id:cycle.id,class_section_id:future.id,subject_id:subjectId,title:"Cohort boundary check",assessment_kind:"assignment",maximum_marks:20,examiner_user_id:examiner.id,moderator_user_id:moderator.id})).rejects.toThrow(/academic year/);
    expect((await pool.query("SELECT count(*)::int AS n FROM assessments WHERE school_id=$1 AND title='Cohort boundary check'",[schoolId])).rows[0].n).toBe(0);
  });

  it("opens marking against a reviewed grading window and preserves the teaching roster through release", async () => {
    const dates=(await pool.query(`SELECT school.timezone,term.starts_on::text,term.ends_on::text,
      ((now() AT TIME ZONE school.timezone)::date+2)::text AS scheduled_on,
      ((now() AT TIME ZONE school.timezone)::date+3)::text AS opens_on,
      ((now() AT TIME ZONE school.timezone)::date+4)::text AS closes_on
      FROM schools school JOIN academic_terms term ON term.school_id=school.id WHERE term.id=$1`,[termId])).rows[0];
    const named = (await pool.query(`INSERT INTO academic_calendars(school_id,name) VALUES($1,'Reviewed marking')
      RETURNING id`,[schoolId])).rows[0];
    const parallel = (await pool.query(`INSERT INTO academic_calendars(school_id,name) VALUES($1,'Parallel marking')
      RETURNING id`,[schoolId])).rows[0];
    const teaching = (await pool.query(`INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on,calendar_id,is_active)
      VALUES($1,'current','Teaching period',$2,$3,$4,true) RETURNING id`,
    [schoolId,dates.starts_on,dates.ends_on,named.id])).rows[0];
    const cohort = (await pool.query(`INSERT INTO class_sections(school_id,academic_year,grade,section,calendar_id,planning_term_id)
      VALUES($1,'current','7','Window',$2,$3) RETURNING id`,[schoolId,named.id,teaching.id])).rows[0];
    const person = (await pool.query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Marking','Learner') RETURNING id",[schoolId])).rows[0];
    const learner = (await pool.query("INSERT INTO students(school_id,person_id,admission_number) VALUES($1,$2,'MARKING-001') RETURNING id",[schoolId,person.id])).rows[0];
    await pool.query("INSERT INTO enrollments(student_id,class_section_id,term_id,roll_number,enrolled_on) VALUES($1,$2,$3,1,$4)",
      [learner.id,cohort.id,teaching.id,dates.starts_on]);
    const makeWindow = async (calendarId: string, kind: string) => (await pool.query(`
      INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on,period_kind,calendar_id,is_active)
      VALUES($1,'current','Marking week',$2,$3,$4,$5,true)
      RETURNING id,revision,name,starts_on::text,ends_on::text`,[schoolId,dates.opens_on,dates.closes_on,kind,calendarId])).rows[0];
    const window=await makeWindow(named.id,"grading");
    const wrongCalendar=await makeWindow(parallel.id,"grading");
    const intake=await makeWindow(named.id,"intake");
    const reference={period_id:window.id,revision:window.revision,name:window.name,starts_on:window.starts_on,ends_on:window.ends_on,time_zone:dates.timezone};
    const request={term_id:teaching.id,name:"Grading test",code:"GRADE-WINDOW",starts_on:dates.starts_on,ends_on:dates.ends_on};
    for (const period_id of [intake.id,wrongCalendar.id,randomUUID()]) {
      await expect(service.createCycle(admin,schoolId,{...request,grading_window:{...reference,period_id}},true)).rejects.toThrow("same academic calendar and year");
    }
    await expect(service.createCycle(admin,schoolId,{...request,grading_window:{...reference,revision:999}},true)).rejects.toThrow("Refresh and review it again");
    await expect(service.createCycle(admin,schoolId,{...request,grading_window:{...reference,time_zone:"Pacific/Kiritimati"}},true)).rejects.toThrow("Refresh and review it again");
    const cycle=await service.createCycle(admin,schoolId,{...request,grading_window:reference},true);
    expect(cycle).toMatchObject({term_id:teaching.id,grading_period_id:window.id,grading_window:reference});
    const anchor = async (date:string, hour:number) => (await pool.query<{time:Date}>(
      "SELECT ($1::date+make_interval(hours => $2::int)) AT TIME ZONE $3 AS time",[date,hour,dates.timezone])).rows[0]!.time;
    const scheduled = await anchor(dates.scheduled_on,9);
    const create = async (title: string) => {
      const assessment=await service.createAssessment(admin,schoolId,{cycle_id:cycle.id,class_section_id:cohort.id,subject_id:subjectId,
        title,assessment_kind:"quiz",maximum_marks:20,scheduled_at:scheduled.toISOString(),duration_minutes:30,
        examiner_user_id:examiner.id,moderator_user_id:moderator.id});
      const ready = await service.action(admin,schoolId,assessment.id,"schedule",{expected_revision:assessment.revision});
      return { id: assessment.id, revision: ready.revision };
    };
    const early=await create("Window quiz"), late=await create("Late quiz");
    const read=await service.detail(admin,schoolId,early.id);
    expect(read.grading_window).toMatchObject({ ...reference,state:"upcoming" });
    const stateOf = (instant: Date) => {
      const environment=createLiveExecutionEnvironment({institution_id:schoolId,clock:{now:()=>instant,nowIso:()=>instant.toISOString()}});
      return <T>(work:()=>Promise<T>)=>executionEnvironmentStorage.run(environment,work);
    };
    const opens=await anchor(dates.opens_on,0), before=stateOf(new Date(opens.getTime()-1)), within=stateOf(opens);
    await expect(before(()=>service.action(admin,schoolId,early.id,"open-marking",{expected_revision:early.revision}))).rejects.toThrow("Marking opens on");
    expect((await before(()=>service.detail(admin,schoolId,early.id))).results).toEqual([]);
    await pool.query("UPDATE academic_terms SET name='Revised marking dates',starts_on=starts_on+1 WHERE id=$1",[window.id]);
    const marking=await within(()=>service.action(admin,schoolId,early.id,"open-marking",{expected_revision:early.revision}));
    const detail=await within(()=>service.detail(examiner,schoolId,early.id));
    expect(detail.grading_window).toMatchObject({...reference,state:"open"});
    expect(detail.assessment.term_id).toBe(teaching.id);
    expect(detail.results).toMatchObject([{student_id:learner.id}]);
    const after=stateOf(new Date((await anchor(dates.closes_on,0)).getTime()+86400000));
    await expect(after(()=>service.action(admin,schoolId,late.id,"open-marking",{expected_revision:late.revision,note:"Ordinary note"})))
      .rejects.toThrow("Add a reason");
    const opened=await after(()=>service.action(admin,schoolId,late.id,"open-marking",{expected_revision:late.revision,late_marking_reason:"Examiner was unavailable"}));
    expect(opened.status).toBe("marking");
    const audit=(await pool.query(`SELECT metadata FROM assessment_audits WHERE assessment_id=$1 AND action='assessment.open-marking'`,
      [late.id])).rows[0];
    expect(audit.metadata).toMatchObject({grading_window:reference,late_marking_reason:"Examiner was unavailable"});
    const row=detail.results[0] as {id:string;revision:number};
    const recorded=await after(()=>service.recordResults(examiner,schoolId,early.id,{expected_assessment_revision:marking.revision,
      results:[{result_id:row.id,outcome:"scored",marks:17,expected_revision:row.revision,reason:"Written quiz marks"}]}));
    const submitted=await after(()=>service.action(examiner,schoolId,early.id,"submit",{expected_revision:recorded.revision}));
    const approved=await after(()=>service.action(moderator,schoolId,early.id,"approve",{expected_revision:submitted.revision,note:"Checked marks"}));
    expect((await after(()=>service.action(admin,schoolId,early.id,"publish",{expected_revision:approved.revision,note:"Release marks"}))).status).toBe("published");

    const policy=await examOperations.policy(admin,schoolId);
    const automatic=await examOperations.savePolicy(admin,schoolId,{
      ...policy,expected_revision:policy.revision,post_completion_marking_mode:"automatic",
    });
    try {
      for (const [title, instant, opensAutomatically] of [
        ["Exam before marking",scheduled,false],
        ["Exam during marking",new Date(opens.getTime()+9*3600000),true],
      ] as const) {
        const exam=await service.createAssessment(admin,schoolId,{
          cycle_id:cycle.id,class_section_id:cohort.id,subject_id:subjectId,title,assessment_kind:"exam",
          maximum_marks:20,scheduled_at:instant.toISOString(),duration_minutes:30,space_id:spaceId,
          examiner_user_id:examiner.id,moderator_user_id:moderator.id,invigilator_user_ids:[examiner.id],
        });
        const offer=(await pool.query("SELECT id,revision FROM assessment_sitting_invigilators WHERE assessment_id=$1",[exam.id])).rows[0];
        await examOperations.respondInvigilator(examiner,schoolId,exam.id,offer.id,{
          command_id:randomUUID(),expected_revision:offer.revision,decision:"accepted",
        });
        const ready=await service.action(admin,schoolId,exam.id,"schedule",{expected_revision:exam.revision});
        const beforeExam=stateOf(instant);
        const operation=await beforeExam(()=>examOperations.detail(examiner,schoolId,exam.id));
        const started=await beforeExam(()=>examOperations.start(examiner,schoolId,exam.id,{expected_revision:operation.sitting!.revision}));
        const attendance=await beforeExam(()=>examOperations.recordAttendance(examiner,schoolId,exam.id,{
          expected_revision:started.sitting.revision,records:[{student_id:learner.id,status:"present",expected_revision:1}],
        }));
        const complete=await beforeExam(()=>examOperations.complete(examiner,schoolId,exam.id,{expected_revision:attendance.sitting_revision}));
        expect(complete.sitting.state).toBe("completed");
        const completedDetail=await beforeExam(()=>service.detail(admin,schoolId,exam.id));
        expect(completedDetail.assessment.status).toBe(opensAutomatically?"marking":"scheduled");
        if (opensAutomatically) {
          expect(completedDetail.results).toMatchObject([{student_id:learner.id,academic_roster_source:{kind:"physical_candidate"}}]);
        } else {
          expect(completedDetail.results).toEqual([]);
          await within(()=>service.action(admin,schoolId,exam.id,"open-marking",{expected_revision:ready.revision}));
          const openedDetail=await within(()=>service.detail(admin,schoolId,exam.id));
          expect(openedDetail.results).toMatchObject([{student_id:learner.id,academic_roster_source:{kind:"physical_candidate"}}]);
        }
      }
    } finally {
      await examOperations.savePolicy(admin,schoolId,{...policy,expected_revision:automatic.revision});
    }
  });

  it("keeps teacher-planned class tests inside assigned assessment scope and principal review",async()=>{
    const now=new Date();const scheduledAt=new Date(now.getTime()+86400000);
    const cycle=await service.createCycle(admin,schoolId,{term_id:termId,name:"Class tests",code:"CLASS-TEST",starts_on:day(now),ends_on:day(new Date(now.getTime()+15*86400000)),result_label:"Class test result"});
    const workspace=await service.workspace(examiner,schoolId);
    expect(workspace).toMatchObject({mode:"staff",can_plan_class_test:true,planner_user_id:examiner.id});
    expect("references" in workspace ? workspace.references.classes : []).toEqual([expect.objectContaining({id:classId})]);
    const input={cycle_id:cycle.id,class_section_id:classId,subject_id:subjectId,title:"English vocabulary test",assessment_kind:"class_test",maximum_marks:20,weight_percent:null,scheduled_at:scheduledAt.toISOString(),duration_minutes:40,venue:"Room 7A",instructions:"Offline written test",evidence_requirement:"optional",examiner_user_id:examiner.id,moderator_user_id:admin.id};
    const planned=await service.createAssessment(examiner,schoolId,input);
    expect(planned).toMatchObject({assessment_kind:"class_test",status:"draft",created_by:examiner.id});
    await expect(service.createAssessment(examiner,schoolId,{...input,title:"Not permitted exam",assessment_kind:"exam"})).rejects.toThrow(/class tests only/i);
    await expect(service.createAssessment(examiner,schoolId,{...input,title:"Self reviewed test",moderator_user_id:examiner.id})).rejects.toThrow(/different people/i);
  });

  it("keeps marking, moderation, publication and correction as separate states",async()=>{
    const now=new Date();const scheduledAt=new Date(now.getTime()+20*60_000);
    const cycle=await service.createCycle(admin,schoolId,{term_id:termId,name:"Term 1 examinations",code:"T1",starts_on:day(now),ends_on:day(new Date(now.getTime()+7*86400000)),result_label:"Term result"});
    const assessment=await service.createAssessment(admin,schoolId,{cycle_id:cycle.id,class_section_id:classId,subject_id:subjectId,title:"English paper",assessment_kind:"exam",maximum_marks:80,weight_percent:30,scheduled_at:scheduledAt.toISOString(),duration_minutes:90,venue:"Hall",instructions:"Offline written paper",evidence_requirement:"optional",examiner_user_id:examiner.id,moderator_user_id:moderator.id,space_id:spaceId,invigilator_user_ids:[examiner.id]});
    assessmentId=assessment.id;
    const actionsFor=async (actor:AuthUser, oversee=false) =>
      (await service.workspaceActions(actor,schoolId,{oversee})).filter(item=>item.id===assessmentId || item.assessment_id===assessmentId);
    expect(await actionsFor(admin)).toEqual([expect.objectContaining({action:"schedule",direction:"needs_me",revision:assessment.revision})]);
    expect(await actionsFor(examiner)).toEqual([]);
    const offer=(await pool.query("SELECT id,revision FROM assessment_sitting_invigilators WHERE assessment_id=$1 AND user_id=$2",[assessmentId,examiner.id])).rows[0];
    invitationStatus.mockClear();
    const controller=new AssessmentsController(service,examOperations);
    const adminRequest={authUser:admin} as AuthenticatedRequest;
    expect(()=>controller.detail(adminRequest,schoolId,assessmentId,"true")).toThrow(/projection_only must be 1/);
    await expect(controller.detail({authUser:guardian} as AuthenticatedRequest,schoolId,assessmentId,"1")).rejects.toThrow(/not assigned/i);
    const projection=await controller.detail(adminRequest,schoolId,assessmentId,"1");
    expect(projection.exam_operation?.invigilators).toEqual([expect.objectContaining({id:offer.id,status:"offered"})]);
    expect(projection.exam_operation?.invigilators[0]).not.toHaveProperty('invitation_status');
    expect(invitationStatus).not.toHaveBeenCalled();
    const normalDetail=await controller.detail(adminRequest,schoolId,assessmentId);
    expect(normalDetail.exam_operation?.invigilators[0]).toMatchObject({id:offer.id,invitation_status:{state:'current'}});
    expect(invitationStatus).toHaveBeenCalledTimes(1);
    await examOperations.respondInvigilator(examiner,schoolId,assessmentId,offer.id,{command_id:randomUUID(),expected_revision:offer.revision,decision:"accepted",note:"Duty accepted"});
    let state=await service.action(admin,schoolId,assessmentId,"schedule",{expected_revision:assessment.revision,note:"Schedule confirmed"});
    const operation=await examOperations.detail(examiner,schoolId,assessmentId);
    expect((await service.workspaceCalendar(guardian,schoolId,day(now),day(new Date(now.getTime()+86400000)),"UTC",studentId))
      .find(item=>item.id===assessmentId)).toMatchObject({title:"English paper"});
    const core=new CampusModelCoreService(database),repository=new WorkspaceRepository(database,new ResponsibilityProjectionService(core),core);
    const at=new Date(),environment=createLiveExecutionEnvironment({institution_id:schoolId,clock:{now:()=>at,nowIso:()=>at.toISOString()}});
    await executionEnvironmentStorage.run(environment,async()=>{
      for(const actor of [admin,examiner,moderator,guardian]) {
        const snapshot=await repository.load({user_id:actor.id,school_id:schoolId,at,execution_environment:environment});
        expect(snapshot.read_authority).toBeTruthy();
        const read=()=>service.workspaceCalendar(actor,schoolId,day(now),day(new Date(now.getTime()+86400000)),"UTC",actor.id===guardian.id?studentId:undefined);
        const direct=await read(), grouped=await runWorkspaceReadAuthority(snapshot.read_authority,read);
        expect(JSON.parse(JSON.stringify(grouped))).toEqual(JSON.parse(JSON.stringify(direct)));
        if(actor.id!==guardian.id)expect(await runWorkspaceReadAuthority(snapshot.read_authority,()=>actionsFor(actor))).toEqual(await actionsFor(actor));
        if(actor.id===guardian.id)await expect(runWorkspaceReadAuthority(snapshot.read_authority,()=>service.workspaceCalendar(actor,schoolId,day(now),day(now),"UTC",randomUUID()))).rejects.toThrow("learner's results");
      }
    });
    expect(await actionsFor(examiner)).toContainEqual(expect.objectContaining({action:"start",kind:"exam_sitting",assessment_id:assessmentId}));
    expect(await actionsFor(moderator)).toEqual([]);
    expect(operation.candidates).toEqual([expect.objectContaining({student_id:studentId,offering_id:null})]);
    const started=await examOperations.start(examiner,schoolId,assessmentId,{expected_revision:operation.sitting!.revision});
    expect(await actionsFor(examiner)).toContainEqual(expect.objectContaining({action:"complete",revision:started.sitting.revision}));
    const attendance=await examOperations.recordAttendance(examiner,schoolId,assessmentId,{expected_revision:started.sitting.revision,records:[{student_id:studentId,status:"present",note:"Identity checked",expected_revision:1}]});
    expect(attendance.records).toEqual([expect.objectContaining({student_id:studentId,status:"present"})]);
    await examOperations.complete(examiner,schoolId,assessmentId,{expected_revision:attendance.sitting_revision});
    state=await service.action(admin,schoolId,assessmentId,"open-marking",{expected_revision:state.revision,note:"Paper completed"});
    expect(await actionsFor(examiner)).toEqual([expect.objectContaining({action:"mark",revision:state.revision,direction:"needs_me"})]);
    expect(await actionsFor(moderator)).toEqual([]);
    let detail=await service.detail(examiner,schoolId,assessmentId);expect(detail.results).toHaveLength(1);expect(detail.results[0]).toMatchObject({student_id:studentId,outcome:"unrecorded",first_name:"Learner",academic_roster_source:{kind:"physical_candidate"}});
    state=await service.recordResults(examiner,schoolId,assessmentId,{expected_assessment_revision:state.revision,results:[{result_id:(detail.results[0] as any).id,outcome:"scored",marks:64,grade:"A",feedback:"Clear written work",expected_revision:(detail.results[0] as any).revision,reason:"Initial marks entry"}]});
    state=await service.action(examiner,schoolId,assessmentId,"submit",{expected_revision:state.revision,note:"Register complete"});
    expect(await actionsFor(examiner)).toEqual([expect.objectContaining({action:"await_moderation",direction:"waiting"})]);
    expect(await actionsFor(moderator)).toEqual([expect.objectContaining({action:"moderate",revision:state.revision,direction:"needs_me"})]);
    await expect(service.action(examiner,schoolId,assessmentId,"approve",{expected_revision:state.revision,note:"Trying self approval"})).rejects.toThrow(/moderator|assessments\.moderate/i);
    state=await service.action(moderator,schoolId,assessmentId,"approve",{expected_revision:state.revision,note:"Checked against paper totals"});
    expect(await actionsFor(admin)).toEqual([expect.objectContaining({action:"publish",revision:state.revision})]);
    expect(await actionsFor(examiner)).toEqual([expect.objectContaining({action:"await_publication",direction:"waiting"})]);
    state=await service.action(admin,schoolId,assessmentId,"publish",{expected_revision:state.revision,note:"First moderated release"});expect(state.status).toBe("published");
    for(const actor of [admin, examiner, moderator]) expect(await actionsFor(actor)).toEqual([]);
    const first=await service.familyResults(guardian,schoolId,studentId);expect(first.results[0]).toMatchObject({marks:"64.00",sequence:1,grade:"A",term_name:"Term 1",academic_year:"current"});

    detail=await service.detail(examiner,schoolId,assessmentId);
    state=await service.recordResults(examiner,schoolId,assessmentId,{expected_assessment_revision:state.revision,results:[{result_id:(detail.results[0] as any).id,outcome:"scored",marks:66,grade:"A",feedback:"Total corrected after recount",expected_revision:(detail.results[0] as any).revision,reason:"Verified addition correction"}]});
    expect(state.status).toBe("marking");
    state=await service.action(examiner,schoolId,assessmentId,"submit",{expected_revision:state.revision,note:"Correction ready"});
    state=await service.action(moderator,schoolId,assessmentId,"approve",{expected_revision:state.revision,note:"Correction independently checked"});
    await service.action(admin,schoolId,assessmentId,"publish",{expected_revision:state.revision,note:"Corrected moderated release"});
    const corrected=await service.familyResults(guardian,schoolId,studentId);expect(corrected.results[0]).toMatchObject({marks:"66.00",sequence:2});
    const publications=await pool.query("SELECT sequence FROM assessment_publications WHERE assessment_id=$1 ORDER BY sequence",[assessmentId]);expect(publications.rows.map((row)=>row.sequence)).toEqual([1,2]);
    const events=await pool.query<{event_type:string;audience_user_ids:string[];payload:{action:string;status:string;revision:number}}>("SELECT event_type,audience_user_ids,payload FROM event_outbox WHERE aggregate_type='assessment' AND aggregate_id=$1 ORDER BY sequence",[assessmentId]);
    expect(events.rows.map((row)=>row.event_type)).toEqual(Array(10).fill("assessment.updated"));
    expect(events.rows.map((row)=>row.payload.action)).toEqual(["schedule","open-marking","results-recorded","submit","approve","publish","correction-started","submit","approve","publish"]);
    expect(events.rows[1]!.audience_user_ids).toEqual(expect.arrayContaining([admin.id,examiner.id,moderator.id]));
    expect(events.rows[1]!.audience_user_ids).not.toContain(guardian.id);
    expect(events.rows.at(-1)!.audience_user_ids).toEqual(expect.arrayContaining([admin.id,examiner.id,moderator.id,guardian.id]));
    const runtimeAuthorization=await pool.query<{examiner_before_publish:boolean;guardian_before_publish:boolean;guardian_on_publish:boolean}>(`SELECT
      event_user_is_authorized($1,'assessment.updated',$2::jsonb,$3) AS examiner_before_publish,
      event_user_is_authorized($1,'assessment.updated',$2::jsonb,$4) AS guardian_before_publish,
      event_user_is_authorized($1,'assessment.updated',$5::jsonb,$4) AS guardian_on_publish`,[
      schoolId,JSON.stringify(events.rows[1]!.payload),examiner.id,guardian.id,JSON.stringify(events.rows.at(-1)!.payload),
    ]);
    expect(runtimeAuthorization.rows[0]).toEqual({examiner_before_publish:true,guardian_before_publish:false,guardian_on_publish:true});
  });

  it("does not expose another institution's learner",async()=>{
    const other=(await pool.query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Other','Learner') RETURNING id",[schoolId])).rows[0];
    const otherStudent=(await pool.query("INSERT INTO students(school_id,person_id,admission_number) VALUES($1,$2,'A-002') RETURNING id",[schoolId,other.id])).rows[0];
    await expect(service.familyResults(guardian,schoolId,otherStudent.id)).rejects.toThrow(/cannot view/i);
  });
});
