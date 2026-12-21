import { nextAttendanceTransition, workspaceAttendanceFacts, type WorkspaceAttendanceClock } from "../src/attendance/workspace-attendance-projection.js";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "../src/database/types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { ResponsibilityProjectionService } from "../src/campus-model-core/responsibility-projection.service.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { runWorkspaceReadAuthority } from "../src/campus-model-core/workspace-read-authority.js";
import { WorkspaceRepository } from "../src/workspace/workspace.repository.js";
import { AcademicWorkspaceContribution } from "../src/workspace/academic-workspace.contribution.js";
import { createTimetableCampusReadersFixture } from "./timetable-campus-readers.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { TeacherFeedbackService } from "../src/teacher-feedback/teacher-feedback.service.js";
import { AcademicReportsService } from "../src/academic-reports/academic-reports.service.js";
import { AssessmentsService } from "../src/assessments/assessments.service.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/academic_workspace_unused_test";
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;

describe.runIf(enabled)("Academic personal schedule and institution oversight", () => {
  afterAll(() => db.destroy());
  it("uses the exact upcoming session close and escalation thresholds before Work is due",async()=>{
    const f=await createTimetableCampusReadersFixture(db,"test-only");
    const subject=await db.insertInto("subjects").values({school_id:f.schoolId,name:"Fictional attendance",code:"ATT-TEMP",short_name:"Attendance"}).returning("id").executeTakeFirstOrThrow();
    await db.updateTable("schools").set({timezone:"UTC"}).where("id","=",f.schoolId).execute();
    await db.updateTable("timetable_slots").set({slot_type:"class",subject_id:subject.id}).where("id","=",f.first).execute();
    await sql`INSERT INTO institution_operating_rules(school_id,updated_by,attendance_academic_mode,attendance_session_close_after_minutes,attendance_overdue_escalation_minutes)
      VALUES(${f.schoolId}::uuid,${f.owner.id}::uuid,'scheduled_session',30,60)
      ON CONFLICT(school_id) DO UPDATE SET attendance_academic_mode='scheduled_session',attendance_session_close_after_minutes=30,attendance_overdue_escalation_minutes=60`.execute(db);
    const at=new Date(`${f.date}T08:00:00Z`), due=`${f.date}T10:15:00.000Z`, escalates=`${f.date}T11:15:00.000Z`;
    const environment=createLiveExecutionEnvironment({institution_id:f.schoolId,clock:{now:()=>at,nowIso:()=>at.toISOString()}});
    await executionEnvironmentStorage.run(environment,async()=>{
      const read=async(userId:string,teacher:boolean,principal:boolean,mode?:WorkspaceAttendanceClock["academic_mode"])=>(await workspaceAttendanceFacts(
        f.schoolId,userId,at,f.date,teacher,principal,f.north.id,mode).execute(db)).rows[0]!;
      const teacher=await read(f.teacher.id,true,false), principal=await read(f.owner.id,false,true);
      expect(teacher.subjectCandidates).toHaveLength(1);
      expect(teacher.subjectCandidates[0]).toMatchObject({id:f.first,teacher_eligible:true,principal_eligible:false});
      expect(nextAttendanceTransition(teacher,at,f.north.id)).toBe(due);
      expect(nextAttendanceTransition(principal,at,f.north.id)).toBe(escalates);
      expect(nextAttendanceTransition(await read(f.otherTeacher.id,true,false),at,f.north.id)).toBeNull();
      expect(nextAttendanceTransition(teacher,new Date(due),f.north.id)).toBeNull();
      expect(await read(f.teacher.id,true,false,"scheduled_session")).toEqual(teacher);
      expect(await read(f.owner.id,false,true,"scheduled_session")).toEqual(principal);
      const repository=new WorkspaceRepository(db,new ResponsibilityProjectionService(f.core),f.core);
      const snapshot=await repository.load({user_id:f.teacher.id,school_id:f.schoolId,at,execution_environment:environment});
      expect(snapshot.attendance_academic_mode).toBe("scheduled_session");
      expect(snapshot.read_authority).toBeTruthy();
      const staleSnapshot={...snapshot,attendance_academic_mode:"daily_class" as const};
      const recovered=await runWorkspaceReadAuthority(snapshot.read_authority,()=>Promise.resolve(repository.operationalDiscovery(f.teacher,staleSnapshot,at,null,f.north.id)));
      expect(recovered?.attendanceFacts).toEqual(teacher);
      expect(recovered?.nextTransition).toBe(due);
      for(const mode of ["daily_class","none"] as const) {
        await db.updateTable("institution_operating_rules").set({attendance_academic_mode:mode}).where("school_id","=",f.schoolId).execute();
        expect(await read(f.teacher.id,true,false,mode)).toEqual(await read(f.teacher.id,true,false));
        expect(await read(f.owner.id,true,true,mode)).toEqual(await read(f.owner.id,true,true));
      }
    });
  },60000);

  it("restarts a failed workspace snapshot on the real PostgreSQL deadlock SQLSTATE", async () => {
    const {schoolId, owner, date} = await createTimetableCampusReadersFixture(db, "test-only");
    const at = new Date(`${date}T08:00:00Z`);
    const environment = createLiveExecutionEnvironment({institution_id:schoolId,clock:{now:()=>at,nowIso:()=>at.toISOString()}});
    await executionEnvironmentStorage.run(environment, async () => {
      const projection = new ResponsibilityProjectionService(new CampusModelCoreService(db));
      const original = projection.loadEffectiveAgentWork.bind(projection);
      let attempts=0;
      projection.loadEffectiveAgentWork = async (transaction,input) => {
        if (++attempts === 1) await sql`DO $$ BEGIN RAISE EXCEPTION 'forced snapshot deadlock' USING ERRCODE = '40P01'; END $$`.execute(transaction);
        return original(transaction,input);
      };
      const repository = new WorkspaceRepository(db,projection);
      const input={user_id:owner.id,school_id:schoolId,at,execution_environment:environment};
      const snapshot = await repository.load(input);
      expect(snapshot.institution.id).toBe(schoolId);
      expect(attempts).toBe(2);
      const concurrent = await Promise.all(Array.from({length:6},()=>repository.load(input)));
      expect(concurrent.every(item=>item.acting_agent_id===snapshot.acting_agent_id)).toBe(true);
    });
  });
  it("retains all eight civil days without repeating a weekly identifier and gives a director a scoped aggregate only", async () => {
    const fixture = await createTimetableCampusReadersFixture(db, "test-only");
    const { schoolId, owner, teacher, otherTeacher, classId, termId, north } = fixture;
    const date = new Date(Date.parse(fixture.date + "T08:00:00Z") + 7 * 86_400_000).toISOString().slice(0,10);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
    const subject = await db.insertInto("subjects").values({ school_id: schoolId, code: "WORK-COVERAGE", name: "Workspace coverage", short_name: "Coverage" }).returning("id").executeTakeFirstOrThrow();
    // Use the retained legacy weekly source, whose period UUID repeats the
    // following week. Every dated occurrence must remain uniquely addressable.
    await db.updateTable("timetable_slots").set({ slot_type: "class", subject_id: subject.id }).where("id", "in", [fixture.first,fixture.second]).execute();
    await db.insertInto("timetable_slots").values(Array.from({ length: 7 }, (_, index) => ({
      term_id: termId, weekday, slot_type: "class" as const, class_section_id: classId, teacher_user_id: teacher.id,
      subject_id: subject.id, period_number: index+3, title: `Additional class ${index+1}`,
      starts_at: `${String(index+11).padStart(2,"0")}:00`, ends_at: `${String(index+11).padStart(2,"0")}:30`, space_id: north.room,
    }))).execute();
    // The fixture director is not the teacher; the other teacher has only a
    // different class. Neither can inherit the original teacher's personal list.
    const at = new Date(`${date}T08:00:00Z`);
    const environment = createLiveExecutionEnvironment({ institution_id: schoolId, clock: { now: () => at, nowIso: () => at.toISOString() } });
    await executionEnvironmentStorage.run(environment, async () => {
      const core = new CampusModelCoreService(db), repository = new WorkspaceRepository(db, new ResponsibilityProjectionService(core));
      const get = (userId: string) => repository.load({ user_id: userId, school_id: schoolId, at, execution_environment: environment });
      const teacherScope = await get(teacher.id);
      const started = performance.now();
      const timeline = await repository.academicTimeline(teacherScope, teacher.id, date, "UTC", at, core);
      const elapsed = Math.round(performance.now() - started);
      expect(timeline.limitations).toEqual([]);
      expect(timeline.legacyDay.filter(row => row.occurrence_date === date)).toHaveLength(9);
      expect(timeline.legacyDay.filter(row => row.legacy_period_id === fixture.first)).toHaveLength(2);
      const lastDay = new Date(Date.parse(date + "T08:00:00Z") + 7 * 86_400_000).toISOString().slice(0,10);
      expect(timeline.legacyDay.at(-1)?.occurrence_date).toBe(lastDay);
      expect(new Set(timeline.legacyDay.map(row => row.occurrence_id)).size).toBe(timeline.legacyDay.length);
      expect(timeline.legacyDay.every(row => row.viewer_teaches && row.class_domain_id === classId)).toBe(true);
      expect((await repository.academicTimeline(await get(owner.id), owner.id, date, "UTC", at, core)).legacyDay).toEqual([]);
      // Founders may also teach. Their actual appointment is still an exact
      // teacher-key match, not derived from all institution timetables.
      await db.updateTable("timetable_slots").set({ teacher_user_id: owner.id }).where("id", "=", fixture.first).execute();
      const founderTimeline = await repository.academicTimeline(await get(owner.id), owner.id, date, "UTC", at, core);
      expect(founderTimeline.legacyDay.map(row => row.legacy_period_id)).toEqual([fixture.first, fixture.first]);
      expect(founderTimeline.legacyDay.every(row => row.viewer_teaches)).toBe(true);
      await db.updateTable("timetable_slots").set({ teacher_user_id: teacher.id }).where("id", "=", fixture.first).execute();
      expect((await repository.academicTimeline(await get(otherTeacher.id), otherTeacher.id, date, "UTC", at, core)).legacyDay.every(row => row.class_domain_id !== classId)).toBe(true);
      console.info(`Academic timeline: ${timeline.legacyDay.length} dated periods over eight civil days in ${elapsed}ms.`);
      const events = new SchoolEventService(db);
      // This aggregate test is independent of assessment/report fixtures.
      const contribution = new AcademicWorkspaceContribution(db, new AssessmentsService(db, events, undefined, core, core),
        new AcademicReportsService(db, events, core, core, core), new TeacherFeedbackService(db, events));
      const aggregate = await contribution.load({ user: owner, snapshot: await get(owner.id), at, localDate: date, timeZone: "UTC", campusId: north.id });
      expect(aggregate.now).toContainEqual(expect.objectContaining({ id: `academic-overview:${north.id}:${date}`,
        detail: "8 scheduled classes · 0 in progress · 8 upcoming", time_label: expect.stringContaining("9:00") }));
      const staff = await contribution.load({ user: teacher, snapshot: teacherScope, at, localDate: date, timeZone: "UTC" });
      expect(staff.now.some(item => item.id.startsWith("academic-overview:"))).toBe(false);
      expect((await sql`SELECT id FROM attendance_session_registers WHERE school_id=${schoolId}::uuid`.execute(db)).rows).toEqual([]);
      expect((await sql`SELECT id FROM campus_model_schedule_occurrences WHERE school_id=${schoolId}::uuid`.execute(db)).rows).toEqual([]);
    });
  });
});
