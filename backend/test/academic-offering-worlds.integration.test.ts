import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "../src/database/types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { createSimulationBranch, SimulationBranchDriver } from "../src/database/simulation-branch.driver.js";
import { SimulationSnapshotStore } from "../src/database/simulation-snapshot-store.js";
import { simulationRequestEnvironment } from "../src/database/simulation-world.service.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { academicRequest, academicOfferingServices, createAcademicOfferingFixture, prepareOfferingExam, publishAcademicOfferingAssessment } from "./academic-offering-cycle.test-support.js";
import { RequestsService } from "../src/requests/requests.service.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const target=process.env.ACADEMIC_OFFERING_SIMULATION_TEST_TARGET_URL;
const enabled=process.env.TEST_DATABASE_ISOLATED==="true"&&Boolean(target);
const source=enabled?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):"postgresql://invalid.invalid/academic_offering_world_unused_test";
types.setTypeParser(1082,value=>value);
const db=new Kysely<Database>({dialect:new PostgresDialect({pool:new Pool({connectionString:source,max:3})})}) as DatabaseService;
afterAll(()=>db.destroy());

import { writeCampusTermWindow } from '../src/schedule-planning/campus-term-windows.js';
describe.runIf(enabled)("canonical academic offerings in captured COW worlds",()=>{
  it("completes a course viva and publishes multi-course reports only in the selected world, preserving Live and sibling authority/history",async()=>{
    const f=await createAcademicOfferingFixture(db),now=f.now,store=new SimulationSnapshotStore(source,requireIsolatedTestDatabaseUrl(target),2),opened:DatabaseService[]=[];
    const programmeId = randomUUID();
    const programme = { request_id: randomUUID(), expected_revision: 0, code: "MTECH-DATA-ENGINEERING", name: "Data Engineering", award: "MTech", department_id: null, terminology: { subject: "Module" }, format_locale: "en-GB" };
    await f.run(() => f.offerings.saveProgramme(f.owner, programmeId, programme));
    const labBatchId = randomUUID();
    await sql`INSERT INTO participation_groups(id,school_id,name,created_by)
      VALUES(${labBatchId}::uuid,${f.schoolId}::uuid,'Practical A1',${f.owner.id}::uuid)`.execute(db);
    await sql`INSERT INTO participation_group_members(school_id,group_id,person_id,starts_on)
      VALUES(${f.schoolId}::uuid,${labBatchId}::uuid,${f.learner.id}::uuid,${f.date(0)}::date)`.execute(db);
    const labPlanId = randomUUID();
    const exam=await f.run(()=>prepareOfferingExam(db,f,"automatic","viva"));
    const {campus_id: examCampus}=await db.selectFrom("campus_spaces").select("campus_id").where("id","=",exam.original.id).executeTakeFirstOrThrow();
    const { campus_id: labCampus, timezone: originalLabZone } = await db.selectFrom('campus_spaces as space')
      .innerJoin('institution_campuses as campus', join => join.onRef('campus.id', '=', 'space.campus_id').onRef('campus.school_id', '=', 'space.school_id'))
      .select(['space.campus_id', 'campus.timezone']).where('space.id', '=', exam.replacement.id).executeTakeFirstOrThrow();
    const course = f.courses.find(item => item.id === f.source.id)!;
    const baseTerm = await db.selectFrom('academic_terms').selectAll()
      .where('id', '=', course.term_id).executeTakeFirstOrThrow();
    const termRevision = baseTerm.revision;
    const calendar = await db.insertInto('academic_calendars')
      .values({ school_id: f.schoolId, name: 'Faculty calendar' }).returning('id').executeTakeFirstOrThrow();
    const parallelPeriod = await db.insertInto('academic_terms').values({
      school_id: f.schoolId, calendar_id: calendar.id, academic_year: baseTerm.academic_year,
      name: baseTerm.name, starts_on: baseTerm.starts_on, ends_on: baseTerm.ends_on, attendance_threshold: baseTerm.attendance_threshold,
    }).returning('id').executeTakeFirstOrThrow();
    const scopedClass = await db.insertInto('class_sections').values({
      school_id: f.schoolId, calendar_id: calendar.id, academic_year: baseTerm.academic_year, grade: 'Year 1', section: 'B',
    }).returning('id').executeTakeFirstOrThrow();
    const markingPeriod = await db.insertInto('academic_terms').values({
      school_id: f.schoolId, calendar_id: calendar.id, academic_year: baseTerm.academic_year,
      period_kind: 'grading', name: 'Faculty marking', starts_on: f.date(7), ends_on: f.date(8),
      attendance_threshold: baseTerm.attendance_threshold, is_active: true,
    }).returning(['id', 'revision', 'name', 'starts_on', 'ends_on']).executeTakeFirstOrThrow();
    const { timezone: markingZone } = await db.selectFrom('schools').select('timezone').where('id', '=', f.schoolId).executeTakeFirstOrThrow();
    const { id: markingPeriodId, ...markingDates } = markingPeriod;
    const reviewedWindow = { ...markingDates, period_id: markingPeriodId, time_zone: markingZone };
    const scopedActivityId = randomUUID();
    for (const [learner, term, roll] of [[f.learner.id, parallelPeriod.id, 1], [f.secondLearner.id, baseTerm.id, 2]] as const) {
      const student = await db.insertInto('students').values({school_id:f.schoolId,person_id:learner,user_id:null,
        admission_number:`ACT-${roll}`,date_of_birth:null,blood_group:null,emergency_contact:null}).returning('id').executeTakeFirstOrThrow();
      await db.insertInto('enrollments').values({student_id:student.id,class_section_id:scopedClass.id,term_id:term,
        enrolled_on:f.date(0),roll_number:roll}).execute();
    }
    const calendarCandidates = async (connection: DatabaseService) => (await sql<{ term_id: string }>`
      SELECT term_id FROM academic_class_teaching_period_candidates(
        ${f.schoolId}::uuid,${scopedClass.id}::uuid,${f.date(4)}::date)`.execute(connection)).rows;

    const counts=async(connection:DatabaseService)=>(await sql<{assessments:number;candidates:number;attendance:number;results:number;publications:number;reports:number;events:number;commands:number}>`SELECT
      (SELECT count(*)::int FROM assessments WHERE school_id=${f.schoolId}::uuid) AS assessments,
      (SELECT count(*)::int FROM assessment_sitting_candidates WHERE school_id=${f.schoolId}::uuid) AS candidates,
      (SELECT count(*)::int FROM assessment_candidate_attendance WHERE school_id=${f.schoolId}::uuid) AS attendance,
      (SELECT count(*)::int FROM assessment_results WHERE school_id=${f.schoolId}::uuid) AS results,
      (SELECT count(*)::int FROM assessment_publications WHERE school_id=${f.schoolId}::uuid) AS publications,
      (SELECT count(*)::int FROM grading_report_batches WHERE school_id=${f.schoolId}::uuid) AS reports,
      (SELECT count(*)::int FROM event_outbox WHERE school_id=${f.schoolId}::uuid) AS events,
      (SELECT count(*)::int FROM campus_model_commands WHERE school_id=${f.schoolId}::uuid) AS commands`.execute(connection)).rows[0]!;
    try{
      const before=await counts(db),snapshot=await store.capture(f.schoolId,now);
      const open=async()=>{
        const run=randomUUID(),scenario=randomUUID(),namespace=`scenario:${scenario}:run:${run}` as const;
        const branch=await createSimulationBranch(store.pool,snapshot,{run_id:run,school_id:f.schoolId,scenario_id:scenario,namespace_id:namespace});
        const driver=new SimulationBranchDriver(store.pool,branch,snapshot),compiler=new PostgresDialect({pool:store.pool});
        const connection=new Kysely<Database>({dialect:{createDriver:()=>driver,createAdapter:()=>compiler.createAdapter(),createQueryCompiler:()=>compiler.createQueryCompiler(),createIntrospector:connection=>compiler.createIntrospector(connection)}}) as DatabaseService;
        opened.push(connection);
        const services=academicOfferingServices(connection);
        return{connection,namespace,...services,run:<T>(work:()=>Promise<T>,virtual_now=now)=>{
          const at=simulationRequestEnvironment({institution_id:f.schoolId,scenario_id:scenario,run_id:run,virtual_now,
            source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:"academic-offering-cycle-world-test",checked_at:now});
          return services.examScope.run(at,()=>executionEnvironmentStorage.run(at,work));
        }};
      };
      const branch=await open(),sibling=await open();
      await branch.run(async()=>{
        expect(await calendarCandidates(branch.connection)).toEqual([{ term_id: parallelPeriod.id }]);
        const classActivity = await branch.planning.create(academicRequest(f.owner), f.schoolId, {
          idempotency_key:scopedActivityId,title:'Faculty class activity',purpose:'teaching',timezone:'Asia/Kolkata',
          starts_on:f.date(4),ends_on:f.date(4),recurrence:'once',starts_at:'17:00',ends_at:'18:00',
          class_section_id:scopedClass.id,term_id:parallelPeriod.id,group_ids:[`class:${scopedClass.id}`],lead_person_id:f.instructor.id,
        });
        await branch.planning.publish(academicRequest(f.owner), f.schoolId, classActivity.id, {idempotency_key:randomUUID(),expected_revision:classActivity.revision});
        expect((await sql`SELECT person_id FROM schedule_plan_roster_sources
          WHERE version_id=${scopedActivityId}::uuid AND source_kind='class'`.execute(branch.connection)).rows).toEqual([{person_id:f.learner.id}]);
        await branch.connection.updateTable('academic_terms').set({ starts_on: f.date(5) })
          .where('id', '=', parallelPeriod.id).where('school_id', '=', f.schoolId).execute();
        expect(await calendarCandidates(branch.connection)).toEqual([]);
        const edit = { ...programme, request_id: randomUUID(), expected_revision: 1, name: "Branch Data Engineering", terminology: { subject: "Unit" }, format_locale: "en-US",
          calendar_default_change:{effective_on:f.date(3),calendar_id:calendar.id} };
        const saved = await branch.offerings.saveProgramme(f.owner, programmeId, edit);
        expect(saved).toMatchObject({ id: programmeId, revision: 2, default_calendar_id:null, calendar_default_change:edit.calendar_default_change });
        expect(await branch.offerings.saveProgramme(f.owner, programmeId, edit)).toEqual(saved);
        const boundary = await branch.connection.selectFrom('academic_programmes').select('calendar_change_at').where('id','=',programmeId).executeTakeFirstOrThrow();
        const instant = boundary.calendar_change_at!.toISOString();
        const before = new Date(Date.parse(instant)-1).toISOString();
        await branch.run(async()=>{
          expect(await branch.offerings.programmes(f.owner)).toMatchObject({programmes:[{id:programmeId,default_calendar_id:null,calendar_default_change:edit.calendar_default_change}]});
        },before);
        await branch.run(async()=>{
          expect(await branch.offerings.programmes(f.owner)).toMatchObject({programmes:[{id:programmeId,default_calendar_id:calendar.id,calendar_default_change:null}]});
          expect(await branch.offerings.saveProgramme(f.owner,programmeId,edit)).toEqual(saved);
        },instant);
        const parallel = f.courses.find(course => course.id === f.parallel.id)!;
        const contact_hours = { lecture: 2.25, tutorial: 1, practical: 3 };
        await branch.offerings.configureAcademicContext(f.owner, parallel.id, { command_id: randomUUID(), expected_revision: 1,
          academic_context: { programme_id: programmeId, programme_key: programme.code, term_id: parallel.term_id,
            subject_id: parallel.subject_id, course_code: parallel.course_code, credits: Number(parallel.credits), contact_hours } });
        expect(await branch.offerings.list(f.learner.actor,{kind:'course',search:'Branch Data Engineering'}))
          .toMatchObject({items:[{id:parallel.id,academic_context:{programme_name:'Branch Data Engineering'}}]});
        expect(await branch.offerings.detail(f.learner.actor, parallel.id))
          .toMatchObject({ academic_context: { programme_id: programmeId, programme_name: edit.name, contact_hours, programme_terminology: edit.terminology },
            academic_presentation: { locale: "en-US", locale_source: "programme", terminology: edit.terminology } });

        const day = f.date(10);
        await branch.connection.updateTable('institution_campuses').set({ timezone: 'Asia/Kathmandu' })
          .where('id', '=', labCampus).where('school_id', '=', f.schoolId).execute();
        const labInput = {
          idempotency_key: randomUUID(), title: "Practical A1", purpose: "teaching", timezone: "Asia/Kathmandu",
          starts_on: day, ends_on: day, recurrence: "once", starts_at: "14:00", ends_at: "15:00",
          offering_id: f.source.id, lab_batch_id: labBatchId, lead_person_id: f.instructor.id,
          space_id: exam.replacement.id, location_kind: 'on_campus',
        };
        const window = { expected_term_revision: termRevision };
        await writeCampusTermWindow(branch.connection, academicRequest(f.owner), f.schoolId, course.term_id, labCampus, {
          ...window, expected_revision: 0, request_id: randomUUID(), override: { starts_on: f.date(11), ends_on: f.date(15) },
        });
        await expect(branch.planning.create(academicRequest(f.owner), f.schoolId, labInput)).rejects.toThrow('Course dates at Academic campus');
        await writeCampusTermWindow(branch.connection, academicRequest(f.owner), f.schoolId, course.term_id, labCampus, {
          ...window, expected_revision: 1, request_id: randomUUID(), override: { starts_on: day, ends_on: f.date(15) },
        });
        const lab = await branch.planning.create(academicRequest(f.owner), f.schoolId, { ...labInput, idempotency_key: labPlanId });
        const publish = { expected_revision: lab.revision, idempotency_key: randomUUID() };
        const savedLab = await branch.planning.publish(academicRequest(f.owner), f.schoolId, lab.id, publish);
        expect(savedLab).toMatchObject({ id: labPlanId, state: 'published', lab_batch_id: labBatchId, timezone: 'Asia/Kathmandu' });
        expect(await branch.planning.publish(academicRequest(f.owner), f.schoolId, lab.id, publish)).toMatchObject(savedLab);
        expect((await sql<{ person_id: string; source_kind: string }>`SELECT person_id,source_kind FROM schedule_plan_roster_sources
          WHERE version_id=${labPlanId}::uuid AND participation_role='participant' ORDER BY source_kind`.execute(branch.connection)).rows)
          .toEqual([{ person_id: f.learner.id, source_kind: 'group' }, { person_id: f.learner.id, source_kind: 'learning_offering' }]);
        expect(await branch.assessments.discovery(f.instructor.actor,f.schoolId)).toEqual({has_assigned:false,can_plan_class_test: false, can_plan_course:true});
        const first=await branch.assessments.createAssessment(f.owner,f.schoolId,exam.input);
        expect(await branch.assessments.createAssessment(f.owner,f.schoolId,exam.input)).toMatchObject({id:first.id});
        const offer=await branch.connection.selectFrom("assessment_sitting_invigilators").select(["id","revision"]).where("assessment_id","=",first.id).executeTakeFirstOrThrow();
        const binding=await branch.connection.selectFrom("assessment_invigilation_offer_bindings").select("message_id").where("assignment_id","=",offer.id).executeTakeFirstOrThrow();
        const readPlaces = (connection: DatabaseService) => new RequestsService(connection)
          .invigilationOfferPlaces(f.instructor.actor,f.schoolId,[binding.message_id]);
        expect(await readPlaces(branch.connection)).toEqual([{
          message_id:binding.message_id,assignment_id:offer.id,revision:offer.revision,
          assessment_id:first.id,title:exam.input.title,campus_id:examCampus,location_label:"Academic campus › Exam Hall",
        }]);
        expect(await readPlaces(db)).toEqual([]);
        await sibling.run(async()=>expect(await readPlaces(sibling.connection)).toEqual([]));
        await branch.exam.respondInvigilator(f.instructor.actor,f.schoolId,first.id,offer.id,{command_id:randomUUID(),expected_revision:offer.revision,decision:"accepted"});
        await branch.assessments.action(f.owner,f.schoolId,first.id,"schedule",{expected_revision:first.revision,idempotency_key:randomUUID()});
        const ready=await branch.exam.detail(f.instructor.actor,f.schoolId,first.id);
        expect(ready.attendance_counts).toMatchObject({total:2,unrecorded:2});
        const frozen=await branch.connection.selectFrom("assessment_sitting_candidates").select(["id","student_id","person_id","offering_id","offering_enrollment_id","offering_enrollment_revision"])
          .where("assessment_id","=",first.id).execute();
        expect(frozen.map(row=>row.person_id).sort()).toEqual([f.learner.id,f.secondLearner.id].sort());
        expect(frozen.every(row=>row.student_id===null&&row.offering_id===f.source.id&&row.offering_enrollment_id&&Number(row.offering_enrollment_revision)>0)).toBe(true);
        const started=await branch.exam.start(f.instructor.actor,f.schoolId,first.id,{expected_revision:ready.sitting!.revision});
        const checked=await branch.exam.recordAttendance(f.instructor.actor,f.schoolId,first.id,{expected_revision:started.sitting.revision,
          records:frozen.map(row=>({candidate_id:row.id,expected_revision:1,status:"present",note:"Present for the branch viva."}))});
        expect(checked.records).toHaveLength(2);
        expect(checked.records.every(row=>row.student_id===null&&row.status==="present")).toBe(true);
        const completed=await branch.exam.complete(f.instructor.actor,f.schoolId,first.id,{expected_revision:checked.sitting_revision});
        expect(completed).toMatchObject({sitting:{state:"completed"},assessment_status:"marking"});
        const marking=await branch.assessments.detail(f.instructor.actor,f.schoolId,first.id);
        expect(marking.results).toEqual(expect.arrayContaining(frozen.map(row=>expect.objectContaining({student_id:null,learner_id:row.person_id,person_id:row.person_id,
          academic_roster_source:expect.objectContaining({kind:"physical_offering_candidate",candidate_id:row.id,as_of:f.date(2)})}))));
        const resultRows=await branch.connection.selectFrom("assessment_results").select(["id","revision"]).where("assessment_id","=",first.id).execute();
        const marks=await branch.assessments.recordResults(f.instructor.actor,f.schoolId,first.id,{expected_assessment_revision:marking.assessment.revision,
          results:resultRows.map(row=>({result_id:row.id,expected_revision:row.revision,outcome:"scored",marks:80,reason:"Reviewed branch viva."}))});
        const submitted=await branch.assessments.action(f.instructor.actor,f.schoolId,first.id,"submit",{expected_revision:marks.revision,idempotency_key:randomUUID()});
        const approved=await branch.assessments.action(f.owner,f.schoolId,first.id,"approve",{expected_revision:submitted.revision,
          note:"Independently reviewed the viva marks.",idempotency_key:randomUUID()});
        await branch.assessments.action(f.owner,f.schoolId,first.id,"publish",{expected_revision:approved.revision,
          note:"Publish the approved viva results in this run.",idempotency_key:randomUUID()});
        const second=await publishAcademicOfferingAssessment(branch.connection,f,f.parallel.id,{marks:90,services:branch});
        expect(await branch.assessments.discovery(f.instructor.actor,f.schoolId)).toEqual({has_assigned:true,can_plan_class_test: false, can_plan_course:true});
        expect((await branch.assessments.ownResults(f.learner.actor,f.schoolId,f.learner.id)).results).toHaveLength(2);
        expect((await branch.assessments.calendar(f.learner.actor,f.schoolId,f.date(2),f.date(2),undefined,"offering_v1",f.learner.id)).items).toHaveLength(2);
        let scheme=await branch.reports.createScheme(f.owner,f.schoolId,{context_kind:"learning_offering",offering_ids:[f.source.id,f.parallel.id],term_id:f.termId,
          name:"Selected world semester report",code:"BRANCH-SEM1",review_mode:"owner_review",idempotency_key:randomUUID(),bands:[{code:"F",label:"Needs support",minimum_percentage:0,maximum_percentage:49.99},{code:"P",label:"Pass",minimum_percentage:50,maximum_percentage:100}]});
        for(const [offering,assessment] of [[f.source,first],[f.parallel,second]] as const){
          const context=f.courses.find(row=>row.id===offering.id)!;
          scheme=await branch.reports.saveSubjectPlan(f.owner,f.schoolId,scheme.id,{offering_id:offering.id,subject_id:context.subject_id,course_code:context.course_code,credits:Number(context.credits),expected_revision:scheme.revision,
            idempotency_key:randomUUID(),components:[{code:"PORT",name:"Portfolio",weight_percentage:100,assessment_ids:[assessment.id]}]});
        }
        const active=await branch.reports.activateScheme(f.owner,f.schoolId,scheme.id,{expected_revision:scheme.revision,idempotency_key:randomUUID()});
        const input={expected_revision:active.revision,idempotency_key:randomUUID()},batch=await branch.reports.generateReport(f.owner,f.schoolId,scheme.id,input);
        expect(await branch.reports.generateReport(f.owner,f.schoolId,scheme.id,input)).toMatchObject({id:batch.id});
        const reviewed=await branch.reports.batchAction(f.owner,f.schoolId,batch.id,"review",{expected_revision:batch.revision,note:"Reviewed selected-world canonical learner results.",idempotency_key:randomUUID()});
        const published=await branch.reports.batchAction(f.owner,f.schoolId,batch.id,"publish",{expected_revision:reviewed.revision,note:"Publish only in this isolated world.",idempotency_key:randomUUID()});
        const details=await branch.reports.reportDetail(f.owner,f.schoolId,batch.id);
        const own=(details.students as Array<{id:string;person_id:string}>).find(row=>row.person_id===f.learner.id)!;
        expect(await branch.reports.transcriptPacket(f.owner,f.schoolId,batch.id,{revision:published.revision,report_id:own.id}))
          .toMatchObject({learners:[{person_id:f.learner.id,reports:[{batch_id:batch.id}]}]});
        expect((await branch.reports.ownReports(f.learner.actor,f.schoolId,f.learner.id)).reports).toHaveLength(1);
        await expect(branch.reports.ownReports(f.learner.actor,f.schoolId,f.secondLearner.id)).rejects.toThrow();
        expect((await branch.connection.selectFrom("grading_report_students").select(["student_id","learner_id","person_id"]).where("batch_id","=",batch.id).execute()).every(row=>row.student_id===null&&row.person_id===row.learner_id)).toBe(true);
        const commands=await branch.connection.selectFrom("campus_model_commands").select(["state","environment_namespace_id"]).where("school_id","=",f.schoolId).where("source_domain","in",["assessments","academic_reports"]).execute();
        expect(commands.length).toBeGreaterThan(10);expect(commands.every(row=>row.state==="accepted"&&row.environment_namespace_id===branch.namespace)).toBe(true);
      });
      for (const selected of [{ run: f.run, offerings: f.offerings }, sibling]) {
        expect(await selected.run(()=>selected.offerings.list(f.learner.actor,{kind:'course',search:'Branch Data Engineering'})))
          .toMatchObject({items:[],has_more:false});
        expect(await selected.run(() => selected.offerings.programmes(f.owner)))
          .toMatchObject({ programmes: [{ id: programmeId, revision: 1, name: programme.name, terminology: programme.terminology, format_locale: "en-GB",default_calendar_id:null,calendar_default_change:null }] });
        expect(await selected.run(() => selected.offerings.detail(f.learner.actor, f.parallel.id)))
          .toMatchObject({ academic_context: { programme_id: null, programme_key: programme.code, contact_hours: null } });
      }
      for (const connection of [db, sibling.connection]) {
        expect(await calendarCandidates(connection)).toEqual([{ term_id: parallelPeriod.id }]);
        expect((await sql`SELECT id FROM schedule_versions WHERE id=${labPlanId}::uuid`.execute(connection)).rows).toEqual([]);
        expect((await sql`SELECT id FROM schedule_versions WHERE id=${scopedActivityId}::uuid`.execute(connection)).rows).toEqual([]);
        expect(await connection.selectFrom('institution_campuses').select('timezone')
          .where('school_id', '=', f.schoolId).where('id', '=', labCampus).executeTakeFirstOrThrow()).toEqual({ timezone: originalLabZone });
      }
      for (const connection of [db, sibling.connection]) {
        expect(await connection.selectFrom('campus_term_window_revisions').select('revision')
          .where('school_id', '=', f.schoolId).where('campus_id', '=', labCampus).execute()).toEqual([]);
      }
      const windowAssessment = await branch.run(async () => {
        const cycle = await branch.assessments.createCycle(f.owner, f.schoolId, {
          term_id: parallelPeriod.id, name: 'Reviewed faculty cycle', code: 'FACULTY-WINDOW',
          starts_on: f.date(6), ends_on: f.date(10), grading_window: reviewedWindow,
        }, true);
        const quiz = await branch.assessments.createAssessment(f.owner, f.schoolId, {
          cycle_id: cycle.id, class_section_id: scopedClass.id, subject_id: course.subject_id,
          title: 'Selected world marking window', assessment_kind: 'quiz', maximum_marks: 20,
          scheduled_at: `${f.date(6)}T09:00:00.000Z`, duration_minutes: 30,
          examiner_user_id: f.instructor.actor.id, moderator_user_id: f.owner.id,
        });
        const scheduled = await branch.assessments.action(f.owner, f.schoolId, quiz.id, 'schedule', { expected_revision: quiz.revision });
        await expect(branch.assessments.action(f.owner, f.schoolId, quiz.id, 'open-marking', { expected_revision: scheduled.revision }))
          .rejects.toThrow('Marking opens on');
        expect((await branch.assessments.detail(f.owner, f.schoolId, quiz.id)).results).toEqual([]);
        const scheme = await branch.reports.createScheme(f.owner, f.schoolId, {
          term_id:parallelPeriod.id, class_section_id:scopedClass.id, name:"Scoped calendar release", code:"SCOPED-WINDOW",
          grading_window:reviewedWindow, review_mode:"owner_review", idempotency_key:randomUUID(),
          bands:[{code:"F",label:"Needs support",minimum_percentage:0,maximum_percentage:49.99},
            {code:"P",label:"Pass",minimum_percentage:50,maximum_percentage:100}],
        }, true);
        return { id: quiz.id, cycleId: cycle.id, revision: scheduled.revision, scheme };
      });
      const opensAt = (await sql<{ at: Date }>`SELECT ${f.date(7)}::date::timestamp AT TIME ZONE ${markingZone} AS at`.execute(db)).rows[0]!.at;
      await branch.run(async () => {
        await branch.assessments.action(f.owner, f.schoolId, windowAssessment.id, 'open-marking', { expected_revision: windowAssessment.revision });
        const detail = await branch.assessments.detail(f.owner, f.schoolId, windowAssessment.id);
        expect(detail.assessment.term_id).toBe(parallelPeriod.id);
        expect(detail.grading_window).toMatchObject({ ...reviewedWindow, state: 'open' });
        expect(detail.results).toHaveLength(1);
        const result = detail.results[0] as { id: string; revision: number };
        const marks = await branch.assessments.recordResults(f.instructor.actor, f.schoolId, windowAssessment.id, {
          expected_assessment_revision:detail.assessment.revision,
          results:[{result_id:result.id,expected_revision:result.revision,outcome:"scored",marks:18,reason:"Reviewed branch quiz"}],
        });
        const submission = await branch.assessments.action(f.instructor.actor,f.schoolId,windowAssessment.id,"submit",{expected_revision:marks.revision});
        const approval = await branch.assessments.action(f.owner,f.schoolId,windowAssessment.id,"approve",{expected_revision:submission.revision,note:"Reviewed branch quiz"});
        await branch.assessments.action(f.owner,f.schoolId,windowAssessment.id,"publish",{expected_revision:approval.revision,note:"Issued branch quiz marks"});
      }, opensAt.toISOString());
      const releaseScheme = await branch.run(async () => {
        const configured = await branch.reports.saveSubjectPlan(f.owner,f.schoolId,windowAssessment.scheme.id,{
          expected_revision:windowAssessment.scheme.revision,subject_id:course.subject_id,
          components:[{code:"QUIZ",name:"Branch quiz",weight_percentage:100,assessment_ids:[windowAssessment.id]}],
          idempotency_key:randomUUID(),
        });
        return branch.reports.activateScheme(f.owner,f.schoolId,configured.id,{
          expected_revision:configured.revision,idempotency_key:randomUUID(),
        });
      }, opensAt.toISOString());
      const reportInput = {expected_revision:releaseScheme.revision,idempotency_key:randomUUID()};
      await branch.run(async () => {
        await expect(branch.reports.generateReport(f.owner,f.schoolId,releaseScheme.id,{
          ...reportInput,idempotency_key:randomUUID(),
        })).rejects.toThrow("Report generation opens on");
      }, new Date(opensAt.getTime()-1).toISOString());
      const gatedReport = await branch.run(async () => {
        const batch = await branch.reports.generateReport(f.owner,f.schoolId,releaseScheme.id,reportInput);
        expect(await branch.reports.generateReport(f.owner,f.schoolId,releaseScheme.id,reportInput)).toMatchObject({id:batch.id,sequence:1});
        expect((await branch.reports.reportDetail(f.owner,f.schoolId,batch.id)).students)
          .toMatchObject([{person_id:f.learner.id,overall_percentage:"90.00"}]);
        return batch;
      }, opensAt.toISOString());
      for (const connection of [db, sibling.connection]) {
        expect(await connection.selectFrom('assessment_cycles').select('id')
          .where('id', '=', windowAssessment.cycleId).execute()).toEqual([]);
        expect(await connection.selectFrom('grading_report_batches').select('id')
          .where('id', '=', gatedReport.id).execute()).toEqual([]);
      }
      expect(await counts(db)).toEqual(before);expect(await sibling.run(()=>counts(sibling.connection))).toEqual(before);
      expect(await f.run(()=>f.assessments.discovery(f.instructor.actor,f.schoolId))).toEqual({has_assigned:false,can_plan_class_test: false, can_plan_course:true});
      expect(await sibling.run(()=>sibling.assessments.discovery(f.instructor.actor,f.schoolId))).toEqual({has_assigned:false,can_plan_class_test: false, can_plan_course:true});
      await sibling.run(async()=>{expect((await sibling.assessments.ownResults(f.learner.actor,f.schoolId,f.learner.id)).results).toEqual([]);expect((await sibling.reports.ownReports(f.learner.actor,f.schoolId,f.learner.id)).reports).toEqual([]);expect((await sibling.assessments.calendar(f.learner.actor,f.schoolId,f.date(2),f.date(2),undefined,"offering_v1",f.learner.id)).items).toEqual([]);});
    }finally{await Promise.all(opened.map(connection=>connection.destroy()));await store.pool.end();}
  },120000);
});
