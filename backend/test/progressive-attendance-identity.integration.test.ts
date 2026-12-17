import { attendanceDayPolicy, attendanceWorkspace as loadAttendanceWorkspace } from "../src/attendance/attendance-workspace.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { ensureOperationalStaffProfile } from "../src/staff-operations/operational-staff-profile.js";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types as pgTypes } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { ResponsibilityProjectionService } from "../src/campus-model-core/responsibility-projection.service.js";
import { ProgressiveSetupService } from "../src/institution-activation/progressive-setup.service.js";
import { datePlusDays, institutionLocalDate } from "../src/institution-activation/progressive-setup.contracts.js";
import { ProgressiveWorkspaceProvisioner } from "../src/institution-onboarding/progressive-workspace.provisioner.js";
import { WorkspaceRepository } from "../src/workspace/workspace.repository.js";
import { institutionSnapshot } from "../src/analytics/institution-metrics.js";
import { operatingRules } from "../src/operating-rules/rules.js";
import { AttendanceModelService } from "../src/attendance-model/attendance-model.service.js";
import { ActivityAttendanceService } from "../src/attendance/activity-attendance.service.js";
import { AcademicParticipationBridge } from "../src/attendance/academic-participation-bridge.service.js";
import { ResponsibilityAttendanceRepository } from "../src/attendance/responsibility-attendance.repository.js";
import { ResponsibilityAttendanceWorkspaceService } from "../src/attendance/responsibility-attendance-workspace.service.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { ExecutionDataPlaneScope } from "../src/database/execution-data-plane.js";
import { ScopedExecutionClock, SystemWallClock } from "../src/database/execution-clock.runtime.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import type { AuthUser, AuthenticatedRequest } from "../src/common/request.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
pgTypes.setTypeParser(1082, (value) => value);
const pool = new Pool({ connectionString: enabled
  ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/unused", max: 3 });
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
const applicationDb = db as DatabaseService;
const core = new CampusModelCoreService(applicationDb);
const provisioner = new ProgressiveWorkspaceProvisioner(core);
const setup = new ProgressiveSetupService(applicationDb, core, core, core);
const repository = new WorkspaceRepository(applicationDb, new ResponsibilityProjectionService(core));
const executionScope = new ExecutionDataPlaneScope();
const wallClock = new SystemWallClock();
const attendanceKernel = new ActivityAttendanceService(applicationDb,core,core,core,core,core);
const attendanceWorkspace = new ResponsibilityAttendanceWorkspaceService(
  repository, new ResponsibilityAttendanceRepository(applicationDb),
  new AttendanceModelService(applicationDb,new SchoolEventService(applicationDb,core),attendanceKernel,
    new AcademicParticipationBridge(applicationDb,attendanceKernel),core,core),
  new ScopedExecutionClock(executionScope, wallClock),
);
afterAll(async () => { await db.destroy(); });

async function founder() {
  const suffix = randomUUID();
  const account = await db.insertInto("users").values({
    username: `identity-${suffix}`, email: `identity-${suffix}@example.test`,
    password_hash: "isolated-test-only-hash", first_name: "", last_name: "", role: "admin",
  }).returning(["id", "email", "first_name", "last_name", "username", "role", "is_active"]).executeTakeFirstOrThrow();
  const schoolId = await db.transaction().execute((transaction) => provisioner.createForAccount(transaction, account, "Asia/Kolkata"));
  const user: AuthUser = { ...account, active_school_id: schoolId };
  return { user, schoolId };
}

function request(user: AuthUser): AuthenticatedRequest {
  return { authUser: user, requestId: randomUUID() } as AuthenticatedRequest;
}

function discoverRegisters(user: AuthUser) {
  const environment = createLiveExecutionEnvironment({ institution_id: user.active_school_id!, clock: wallClock });
  return executionScope.run(environment, () => attendanceWorkspace.workspace(user, environment, {
    mode: "live", institution_id: user.active_school_id!, namespace_id: environment.namespace_id,
  }, { surface: "registers", date: undefined, case_id: undefined }));
}

describe.skipIf(!enabled)("progressive Attendance canonical identity bridge", () => {
  it("opens the campus day across midnight and preserves the accepted register clock", async () => {
    const { user, schoolId } = await founder();
    // Start after the founder account became effective and use a Sunday in UK winter.
    const year = new Date().getUTCFullYear() + 1;
    const december = `${year}-12-07`;
    const sunday = datePlusDays(december, (7 - new Date(`${december}T12:00:00Z`).getUTCDay()) % 7);
    const monday = datePlusDays(sunday, 1);
    const instant = new Date(`${sunday}T16:30:00.000Z`);
    const live = createLiveExecutionEnvironment({ institution_id: schoolId, clock: { now: () => instant, nowIso: () => instant.toISOString() } });
    const run = <T>(work: () => Promise<T>) => executionEnvironmentStorage.run(live, work);
    await db.updateTable("schools").set({ timezone: "Europe/London" }).where("id", "=", schoolId).execute();
    const campus = await db.insertInto("institution_campuses").values({
      school_id: schoolId, campus_type: "branch", code: "PER", name: "Perth", timezone: "Australia/Perth",
      parent_campus_id: null, created_by: user.id, updated_by: user.id,
    }).returning("id").executeTakeFirstOrThrow();
    const term = await db.insertInto("academic_terms").values({
      school_id: schoolId, name: "December block", academic_year: String(year),
      starts_on: datePlusDays(institutionLocalDate("Europe/London"), -7), ends_on: `${year}-12-31`, attendance_threshold: "75", is_active: true,
    }).returning("id").executeTakeFirstOrThrow();
    const group = await db.insertInto("class_sections").values({
      school_id: schoolId, grade: "Digital Design", section: "A", academic_year: String(year),
    }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("class_campus_placements").values({
      school_id: schoolId, class_section_id: group.id, campus_id: campus.id, home_space_id: null, assigned_by: user.id,
      effective_from: monday, effective_until: null,
    }).execute();
    const input = { existing_class_id: group.id, participant_names: ["Perth Learner"],
      responsible: { kind: "current_user", self_teaches: true }, session: { starts_at: "09:00", ends_at: "10:00" } };
    const configured = await run(() => setup.setupAttendance(user, schoolId, input, request(user)));
    expect(configured).toMatchObject({
      resources: { term_id: term.id, class_section_id: group.id },
      destination: `/areas/attendance/registers?class_section_id=${group.id}&date=${monday}`,
      readiness: { status: "working", operation: { scope: { id: group.id, date: monday } } },
    });
    const slot = await db.selectFrom("timetable_slots").select(["id", "weekday"]).where("class_section_id", "=", group.id).executeTakeFirstOrThrow();
    expect(slot.weekday).toBe(1);
    expect((await sql<{ starts_at: Date }>`SELECT occurrence.starts_at
      FROM campus_model_schedule_occurrences occurrence JOIN campus_model_events event ON event.id=occurrence.change_event_id
      WHERE event.school_id=${schoolId}::uuid AND event.source_record_id=${slot.id}::text AND occurrence.occurrence_date=${monday}::date`.execute(db)).rows
      .map(row => row.starts_at.toISOString())).toEqual([`${monday}T01:00:00.000Z`]);
    expect(await run(() => attendanceDayPolicy(db, schoolId, group.id, term.id, monday))).toMatchObject({ completed: true, instructional: true });
    expect(await run(() => attendanceDayPolicy(db, schoolId, group.id, term.id, sunday))).toMatchObject({ instructional: false });
    expect(await run(() => loadAttendanceWorkspace(db, schoolId, user.id, "admin", monday))).toMatchObject([{ date_open: true, can_mark: true }]);
    const registerList = new ResponsibilityAttendanceRepository(applicationDb);
    expect(await run(() => registerList.dailyRegisters({ school_id: schoolId, date: monday,
      access: { view_all: true, record_all: true, view_class_ids: [], record_class_ids: [] },
    }))).toMatchObject([{ date_open: true, can_mark: true, operating_timezone: "Australia/Perth" }]);
    const bridge = new AcademicParticipationBridge(applicationDb, attendanceKernel);
    const register = await run(() => bridge.prepareDaily(user, schoolId, group.id, monday, true));
    expect(register.context).toMatchObject({ timezone: "Australia/Perth", starts_at: new Date(`${sunday}T16:00:00.000Z`), ends_at: new Date(`${monday}T16:00:00.000Z`) });
    await db.updateTable("institution_campuses").set({ timezone: "Pacific/Auckland" }).where("id", "=", campus.id).execute();
    const reopened = await run(() => bridge.prepareDaily(user, schoolId, group.id, monday, true));
    expect(reopened.register_id).toBe(register.register_id);
    expect(reopened.context).toMatchObject({ timezone: register.context.timezone, starts_at: register.context.starts_at, ends_at: register.context.ends_at });
    const destination = await db.insertInto("institution_campuses").values({
      school_id: schoolId, campus_type: "branch", code: "LON", name: "London", timezone: "Europe/London",
      parent_campus_id: null, created_by: user.id, updated_by: user.id,
    }).returning("id").executeTakeFirstOrThrow();
    await db.updateTable("class_campus_placements").set({ effective_until: monday }).where("class_section_id", "=", group.id).execute();
    await db.insertInto("class_campus_placements").values({
      school_id: schoolId, class_section_id: group.id, campus_id: destination.id, home_space_id: null, assigned_by: user.id,
      effective_from: datePlusDays(monday, 1), effective_until: null,
    }).execute();
    await expect(run(() => setup.setupAttendance(user, schoolId, { ...input, participant_names: ["Unaccepted Learner"],
      session: { ...input.session, weekdays: [2] },
    }, request(user)))).rejects.toThrow("The first register falls under a different campus clock.");
    expect(await db.selectFrom("timetable_slots").select("id").where("class_section_id", "=", group.id).execute()).toEqual([{ id: slot.id }]);
    expect(await db.selectFrom("enrollments").select("student_id").where("class_section_id", "=", group.id).execute())
      .toEqual([{ student_id: configured.resources.student_ids[0]! }]);
  });

  it("uses a selected class’s exact calendar and starts new classes on the inherited calendar", async () => {
    const { user, schoolId } = await founder();
    const date = institutionLocalDate("Asia/Kolkata");
    const calendar = await db.insertInto("academic_calendars").values({ school_id: schoolId, name: "Undergraduate" })
      .returning("id").executeTakeFirstOrThrow();
    const values = { school_id: schoolId, name: "Teaching block", academic_year: "2026-27",
      starts_on: datePlusDays(date, -2), ends_on: datePlusDays(date, 10), attendance_threshold: "75", is_active: true };
    const inherited = await db.insertInto("academic_terms").values({ ...values, starts_on: datePlusDays(date, -1) })
      .returning("id").executeTakeFirstOrThrow();
    const scoped = await db.insertInto("academic_terms").values({ ...values, calendar_id: calendar.id })
      .returning("id").executeTakeFirstOrThrow();
    await db.insertInto("academic_terms").values({ ...values, calendar_id: calendar.id, period_kind: "intake", starts_on: date }).execute();
    const group = await db.insertInto("class_sections").values({ school_id: schoolId, calendar_id: calendar.id,
      academic_year: values.academic_year, grade: "Design", section: "A" }).returning("id").executeTakeFirstOrThrow();
    const input = { participant_names: ["Calendar Learner"], responsible: { kind: "current_user", self_teaches: true },
      session: { starts_at: "09:00", ends_at: "10:00", weekdays: [1, 2, 3, 4, 5, 6, 7] } };
    const accepted = await setup.setupAttendance(user, schoolId, { ...input, existing_class_id: group.id }, request(user));
    expect(accepted.resources).toMatchObject({ class_section_id: group.id, term_id: scoped.id });
    expect(accepted.readiness).toMatchObject({ status: "working", operation: { scope: { id: group.id, date } } });
    expect((await discoverRegisters(user)).registers).toEqual(expect.arrayContaining([
      expect.objectContaining({ class_section_id: group.id, term_id: scoped.id }),
    ]));
    const tomorrow = datePlusDays(date, 1), nextWeekday = new Date(`${tomorrow}T12:00:00Z`).getUTCDay() || 7;
    const created = await setup.setupAttendance(user, schoolId, {
      ...input, group_name: "New class", session: { ...input.session, weekdays: [nextWeekday] },
    }, request(user));
    expect(created.resources.term_id).toBe(inherited.id);
    expect(created.destination).toBe(`/areas/attendance/registers?class_section_id=${created.resources.class_section_id}&date=${tomorrow}`);
    const snapshot = async () => ({
      terms: await db.selectFrom("academic_terms").select("id").where("school_id", "=", schoolId).orderBy("id").execute(),
      slots: await db.selectFrom("timetable_slots").select(["id", "term_id"]).where("class_section_id", "=", group.id).orderBy("id").execute(),
      roster: await db.selectFrom("enrollments").select(["id", "term_id"]).where("class_section_id", "=", group.id).orderBy("id").execute(),
    });
    const before = await snapshot();
    expect(before.slots.every(slot => slot.term_id === scoped.id)).toBe(true);
    expect(before.roster.map(student => student.term_id)).toEqual([scoped.id]);
    const rerun = await setup.setupAttendance(user, schoolId, { ...input, existing_class_id: group.id }, request(user));
    expect(rerun.created).toMatchObject({ group: false, participants: 0, assignment: false, sessions: 0 });
    expect(await snapshot()).toEqual(before);
    await db.updateTable("academic_terms").set({ ends_on: date }).where("id", "=", scoped.id).execute();
    await expect(setup.setupAttendance(user, schoolId, { ...input, existing_class_id: group.id,
      participant_names: ["Out of window"], session: { ...input.session, weekdays: [nextWeekday] } }, request(user)))
      .rejects.toThrow("None of the selected days fall within this teaching period");
    expect(await snapshot()).toEqual(before);
    await db.insertInto("academic_terms").values({ ...values, name: "Parallel default block" }).execute();
    await expect(setup.setupAttendance(user, schoolId, { ...input, group_name: "Unresolved" }, request(user)))
      .rejects.toThrow("More than one teaching period applies");
    expect(await db.selectFrom("class_sections").select("id").where("school_id", "=", schoolId)
      .where("grade", "=", "Unresolved").execute()).toEqual([]);
    expect(await db.selectFrom("students").select("id").where("school_id", "=", schoolId).execute()).toHaveLength(2);
  });

  it("gives a new founder one person-backed operational profile and exact canonical class work", async () => {
    const { user, schoolId } = await founder();
    const initialIdentity = await db.transaction().execute((transaction) => core.resolveAccountEndpoint(transaction, {
      school_id: schoolId, user_id: user.id, at: new Date().toISOString(),
    }));
    expect(initialIdentity.acting).toBe(true);
    const input = {
      group_name: "Identity class", participant_names: ["Learner One", "Learner Two"],
      responsible: { kind: "current_user", self_teaches: true, display_name: "Identity Owner" },
      session: { starts_at: "09:00", ends_at: "09:30", weekdays: [1, 2, 3, 4, 5, 6, 7] },
    };
    const accepted = await setup.setupAttendance(user, schoolId, input, request(user));
    const profile = await db.selectFrom("staff_profiles").selectAll()
      .where("school_id", "=", schoolId).where("user_id", "=", user.id).executeTakeFirstOrThrow();
    expect(profile).toMatchObject({
      person_id: initialIdentity.person_id, status: "active", employment_type: "unspecified", joined_on: null,
    });
    const projected = await repository.load({ school_id: schoolId, user_id: user.id, at: new Date(), execution_environment: null });
    expect(projected.acting_agent_id).toBe(initialIdentity.agent_id);
    expect(projected.membership_roles).toEqual(["admin", "staff"]);
    expect(projected.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ action_key: "attendance.view", scope: expect.objectContaining({ kind: "class", id: accepted.resources.class_section_id }) }),
      expect.objectContaining({ action_key: "attendance.record", scope: expect.objectContaining({ kind: "class", id: accepted.resources.class_section_id }) }),
      expect.objectContaining({ action_key: "timetable.view" }),
    ]));
    const repeat = await setup.setupAttendance(user, schoolId, {
      ...input, group_name: undefined, existing_class_id: accepted.resources.class_section_id,
      participant_names: [], existing_student_ids: accepted.resources.student_ids,
    }, request(user));
    expect(repeat.created).toMatchObject({ assignment: false, group: false, participants: 0, sessions: 0 });
    const counts = (await sql<{ profiles: number; people: number }>`SELECT
      (SELECT count(*)::int FROM staff_profiles WHERE school_id=${schoolId}::uuid) profiles,
      (SELECT count(*)::int FROM school_people WHERE school_id=${schoolId}::uuid) people`.execute(db)).rows[0];
    expect(counts).toEqual({ profiles: 1, people: 3 });
    const metrics = await institutionSnapshot(applicationDb, {
      school: schoolId, term: accepted.resources.term_id, today: accepted.destination.split("date=")[1]!,
      from: "2000-01-01", to: accepted.destination.split("date=")[1]!, classId: null, timezone: "Asia/Kolkata",
    });
    // The approved register appointment is already asserted above. The founder's
    // existing work profile still describes the person's administrative role.
    expect(profile.staff_kind).toBe("non_teaching");
    expect(metrics).toMatchObject({ teaching_staff: 0, non_teaching_staff: 1, students: 2 });
    await db.updateTable("staff_profiles").set({ status: "inactive" }).where("id", "=", profile.id).execute();
    const inactive = await repository.load({ school_id: schoolId, user_id: user.id, at: new Date(), execution_environment: null });
    expect(inactive.assignments).toEqual([]);
    await expect(setup.setupAttendance(user, schoolId, input, request(user))).rejects.toThrow("staff access is not active");
  });

  it("reuses the exact retained person through the current work-profile bridge, and replay does nothing", async () => {
    const { user, schoolId } = await founder();
    const group = await db.insertInto("class_sections").values({
      school_id: schoolId, academic_year: "2026-27", grade: "Repair", section: "", board: "", room_number: "", updated_by: user.id,
    }).returning("id").executeTakeFirstOrThrow();
    const type = await db.selectFrom("staff_responsibility_types").select("id")
      .where("school_id", "=", schoolId).where("code", "=", "class_teacher").executeTakeFirstOrThrow();
    const retainedAssignment=await db.insertInto("class_section_staff_assignments").values({
      school_id: schoolId, class_section_id: group.id, user_id: user.id, access_role_id: type.id,
      role: "class_teacher", subject_id: null, valid_from: "2026-01-01", valid_until: "2099-12-31", assigned_by: user.id,
    }).returning(['id','access_revision']).executeTakeFirstOrThrow();
    const before = await repository.load({ school_id: schoolId, user_id: user.id, at: new Date(), execution_environment: null });
    expect(before.membership_roles).toEqual(["admin"]);
    expect(before.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ action_key: "attendance.record", scope: expect.objectContaining({ id: group.id }) }),
    ]));
    await db.insertInto("audit_events").values({
      actor_id: user.id, school_id: schoolId, action: "progressive.attendance.configured", target_type: "class_section",
      target_id: group.id, request_id: randomUUID(), ip_hash: null, metadata: { responsible_user_id: user.id },
    }).execute();
    const migration = await readFile(new URL("../migrations/153_attendance_responsible_person_identity.sql", import.meta.url), "utf8");
    // 153 is immutable historical upgrade evidence, not an active repair engine
    // to rerun after 216 removed its compatibility fields. Current provisioning
    // uses the explicit exact-account identity port and current profile writer.
    expect(migration).toContain("progressive.attendance.identity_repaired");
    expect(migration).toContain("profile.person_id=agent.person_id");
    const repair=()=>db.transaction().execute(tx=>ensureOperationalStaffProfile(tx,core,{school_id:schoolId,user_id:user.id,
      actor_user_id:user.id,at:new Date().toISOString(),staff_kind:'teaching',designation:'Attendance responsible person'}));
    const repaired=await repair();expect((await repair()).id).toBe(repaired.id);
    // Current provisioning already linked the founder to a profile, and the
    // explicit class appointment projects access. The identity bridge adds no grant.
    expect((await repository.load({ school_id: schoolId, user_id: user.id, at: new Date(), execution_environment: null })))
      .toMatchObject({ membership_roles: before.membership_roles, assignments: before.assignments });
    await db.insertInto('school_memberships').values({school_id:schoolId,user_id:user.id,role:'staff',is_active:true}).execute();
    await sql`SELECT reconcile_campus_responsibility_binding_source(${schoolId}::uuid,'class_assignment',${retainedAssignment.id}::uuid,${retainedAssignment.access_revision})`.execute(db);
    const after = await repository.load({ school_id: schoolId, user_id: user.id, at: new Date(), execution_environment: null });
    expect(after.acting_agent_id).toBe(before.acting_agent_id);
    expect(after.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ action_key: "attendance.view" }),
      expect.objectContaining({ action_key: "attendance.record" }),
    ]));
    expect((await sql<{ profiles: number; people: number; audits: number }>`SELECT
      (SELECT count(*)::int FROM staff_profiles WHERE school_id=${schoolId}::uuid) profiles,
      (SELECT count(*)::int FROM school_people WHERE school_id=${schoolId}::uuid) people,
      (SELECT count(*)::int FROM audit_events WHERE school_id=${schoolId}::uuid AND action='progressive.attendance.identity_repaired') audits`.execute(db)).rows[0])
      .toEqual({ profiles: 1, people: 1, audits: 0 });
  });

  it("rediscovers the class register without a class/date deep link and preserves exact responsibility scope", async () => {
    const { user, schoolId } = await founder();
    const accepted = await setup.setupAttendance(user, schoolId, {
      group_name: "Visible class", participant_names: ["Learner Register"],
      responsible: { kind: "current_user", self_teaches: true, display_name: "Register Owner" },
      session: { starts_at: "11:25", ends_at: "12:25", weekdays: [1, 2, 3, 4, 5, 6, 7] },
    }, request(user));
    expect(await operatingRules(db, schoolId)).toMatchObject({ attendance_academic_mode: "daily_class", revision: 1 });
    const unrelated = (await sql<{ id: string }>`INSERT INTO class_sections(school_id,academic_year,grade,section,updated_by)
      SELECT school_id,academic_year,'Unassigned class','',${user.id}::uuid FROM class_sections
      WHERE id=${accepted.resources.class_section_id}::uuid RETURNING id`.execute(db)).rows[0]!;
    await sql`INSERT INTO timetable_slots(class_section_id,term_id,subject_id,weekday,period_number,starts_at,ends_at,
      slot_type,title,room,space_id,teacher_user_id,teacher_designation,updated_by)
      SELECT ${unrelated.id}::uuid,term_id,subject_id,weekday,period_number,starts_at,ends_at,
        slot_type,title,room,space_id,teacher_user_id,teacher_designation,updated_by
      FROM timetable_slots WHERE class_section_id=${accepted.resources.class_section_id}::uuid`.execute(db);
    const discovered = await discoverRegisters(user);
    expect(discovered.mode).toBe("daily_class");
    expect(discovered.registers).toEqual([expect.objectContaining({
      class_section_id: accepted.resources.class_section_id, student_count: 1, instructional: true, can_mark: true,
    })]);
    expect((await sql<{ source: string }>`SELECT metadata->>'source' source FROM audit_events
      WHERE school_id=${schoolId}::uuid AND action='operating_rules.attendance.initialized'`.execute(db)).rows)
      .toEqual([{ source: "explicit_progressive_class_register_setup" }]);

    // A world captured before the correction has accepted class-register evidence
    // but no rule row. The same resolver recovers its grain without mutating it.
    await sql`DELETE FROM institution_operating_rules WHERE school_id=${schoolId}::uuid`.execute(db);
    const retained = await discoverRegisters(user);
    expect(retained.mode).toBe("daily_class");
    expect(retained.registers.map((row) => row.class_section_id)).toEqual([accepted.resources.class_section_id]);
    expect((await sql<{ count: number }>`SELECT count(*)::int count FROM institution_operating_rules
      WHERE school_id=${schoolId}::uuid`.execute(db)).rows[0]?.count).toBe(0);

    await sql`INSERT INTO institution_operating_rules(school_id,attendance_academic_mode,updated_by)
      VALUES(${schoolId}::uuid,'scheduled_session',${user.id}::uuid)`.execute(db);
    expect((await discoverRegisters(user)).mode).toBe("scheduled_session");
    expect((await discoverRegisters(user)).registers).toEqual([]);
  });

  it("does not replace an explicit subject-session or disabled policy, or infer a grain without accepted setup", async () => {
    const { user, schoolId } = await founder();
    expect((await operatingRules(db, schoolId)).attendance_academic_mode).toBe("scheduled_session");
    const input = { group_name: "Must not create", participant_names: ["No change"],
      responsible: { kind: "current_user", self_teaches: true, display_name: "Operator" },
      session: { starts_at: "09:00", ends_at: "09:30" } };
    for (const mode of ["scheduled_session", "none"]) {
      await sql`INSERT INTO institution_operating_rules(school_id,attendance_academic_mode,updated_by)
        VALUES(${schoolId}::uuid,${mode},${user.id}::uuid)
        ON CONFLICT(school_id) DO UPDATE SET attendance_academic_mode=EXCLUDED.attendance_academic_mode`.execute(db);
      await expect(setup.setupAttendance(user, schoolId, input, request(user))).rejects.toThrow(
        mode === "scheduled_session" ? "uses subject-session attendance" : "attendance is disabled");
      expect((await operatingRules(db, schoolId)).attendance_academic_mode).toBe(mode);
      expect((await db.selectFrom("class_sections").select("id").where("school_id", "=", schoolId).execute())).toEqual([]);
    }
  });
});
