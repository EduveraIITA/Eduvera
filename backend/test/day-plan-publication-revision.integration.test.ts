import { AccessRolesService } from "../src/roles/access-roles.service.js";
import { readCampusPolicyAccess } from "../src/roles/campus-policy-access.js";
import { readCampusTermWindow, writeCampusTermWindow } from "../src/schedule-planning/campus-term-windows.js";
import { createHash, randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "../src/database/types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { DayPlanService } from "../src/day-plans/day-plan.service.js";
import { comparable, type PlanPeriod } from "../src/day-plans/contracts.js";
import { effectiveSchedule } from "../src/day-plans/schedule.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import { createAcceptedTeachingCover, createTeachingSessionFixture, teachingDay, teachingRequest, teachingSessionServices } from "./teaching-sessions.test-support.js";
import { resourceLoanServices } from "./resource-loans.test-support.js";
import { classPracticeServices } from "./class-practice.test-support.js";
import { createStaffCoverageReconciliationTestDouble } from "./staff-coverage-reconciliation.test-support.js";
import { hashPassword } from "../src/auth/password.js";
import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { SimulationSnapshotStore } from "../src/database/simulation-snapshot-store.js";
import { createSimulationBranch, SimulationBranchDriver } from "../src/database/simulation-branch.driver.js";
import { simulationRequestEnvironment } from "../src/database/simulation-world.service.js";
import { initializeSimulationResources, SimulationResourceStore } from "../src/database/simulation-resources.store.js";
import { bindSimulationResources, unbindSimulationResources } from "../src/common/simulation-resources.js";
import { ExecutionEffectRouter } from "../src/campus-model-core/execution-effects.runtime.js";
import { EXECUTION_EFFECT_KINDS } from "../src/campus-model-core/execution-effects.contracts.js";
import { localInstantChoices } from "../src/schedule-planning/shared-recurrence.js";
import { CalendarIntegrationsService } from "../src/calendar-integrations/calendar-integrations.service.js";
import { AssessmentsService } from "../src/assessments/assessments.service.js";
import { CampusDatesService } from "../src/campus-dates/campus-dates.service.js";
import { CampusDatesModel } from "../src/campus-dates/campus-dates.model.js";
import { campusOperationsServices } from "./campus-operations.test-support.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/pub_revision_owner_unused_test";
const target = process.env.CAMPUS_PERSONAL_SIMULATION_TEST_TARGET_URL;
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
afterAll(() => db.destroy());
const hash = (rows: PlanPeriod[]) => createHash("sha256").update(JSON.stringify([...rows].sort((a, b) => a.period_number - b.period_number).map(comparable))).digest("hex");

describe.skipIf(!enabled)("published day-plan identity under accepted teaching cover", () => {
  it("refuses a dated lesson that overlaps a published duty across campus dates and preserves the editable draft", async () => {
    const password=`Daily-plan-${randomUUID()}`;
    const f = await createTeachingSessionFixture(db,{passwordHash:await hashPassword(password)});
    const events = campusOperationsServices(db).events;
    const topology = resourceLoanServices(db).topology;
    const campus = await topology.createCampus(f.owner, f.schoolId, {
      name: "Kathmandu teaching site", code: "KTM-DAY", campus_type: "branch", timezone: "Asia/Kathmandu",
    }, teachingRequest(f.owner));
    const eventCampus = await topology.createCampus(f.owner, f.schoolId, {
      name: "Honolulu duty site", code: "HNL-DAY", campus_type: "branch", timezone: "Pacific/Honolulu",
    }, teachingRequest(f.owner));
    const space = (await sql<{id:string}>`INSERT INTO campus_spaces(school_id,campus_id,name,code,kind,created_by,updated_by)
      VALUES(${f.schoolId}::uuid,${eventCampus.id}::uuid,'Duty room','DUTY','classroom',${f.owner.id}::uuid,${f.owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!.id;
    const request = () => teachingRequest(f.owner);
    const command = () => ({school_id:f.schoolId,idempotency_key:randomUUID()});
    const starts_at = `${f.date}T08:15:00.000Z`, ends_at = `${f.date}T08:45:00.000Z`;
    const event = await events.create(request(), {...command(),event_type:"workshop",title:"Honolulu staff duty",
      space_id:space,starts_at,ends_at,audience:{mode:"school"},participation_requirement:"mandatory",
      requires_rsvp:false,requires_guardian_consent:false,payment_required:false,
      sessions:[{title:"Duty",session_type:"activity",starts_at,ends_at,use_event_space:true,attendance_mode:"none"}],
      staff:[{user_id:f.teacher.id,role:"duty_staff"}]});
    // Use an adjacent academic period before the Event publishes.
    const draft = await f.dayPlans.start(request(),{...command(),class_section_id:f.classId,date:f.date,planning_campus_id:campus.id});
    const period:PlanPeriod={subject_id:null,period_number:1,starts_at:"14:00",ends_at:"14:30",title:"Kathmandu lesson",
      slot_type:"class",room:"",teacher_user_id:f.teacher.id,cancelled:false,materials:[]};
    // The older base lesson uses UTC at 08:00–09:00; move it outside the commitment first.
    const adjacent=await f.dayPlans.save(request(),draft.id,{...command(),expected_revision:draft.revision,
      periods:[{...period,starts_at:"14:45",ends_at:"15:15"}],notice:"",reason:"Move the lesson for the duty"});
    const published=await f.dayPlans.publish(request(),draft.id,{...command(),expected_revision:adjacent.revision});
    await events.publish(request(),event.id,{...command(),expected_revision:event.revision});
    const duty=(await sql<{revision:number}>`SELECT revision FROM campus_events WHERE id=${event.id}::uuid`.execute(db)).rows[0]!;
    const revised=await f.dayPlans.start(request(),{...command(),class_section_id:f.classId,date:f.date,planning_campus_id:campus.id});
    const saved=await f.dayPlans.save(request(),revised.id,{...command(),expected_revision:revised.revision,
      periods:[period],notice:"",reason:"Retiming the lesson"});
    const before=(await sql<{published_version:number|null;draft_version:number|null;revision:number}>`SELECT published_version,draft_version,revision FROM day_plans WHERE id=${revised.id}::uuid`.execute(db)).rows[0]!;
    expect(before.published_version).toBe(published.version);
    const refused={...command(),expected_revision:saved.revision};
    const refusal={response:{code:"day_plan_publication_refused",message:expect.stringContaining("Honolulu staff duty"),fields:{
      school_id:f.schoolId,actor_user_id:f.owner.id,plan_id:revised.id,command_id:refused.idempotency_key,expected_revision:saved.revision,operation:"publish",
    }}};
    await expect(f.dayPlans.publish(request(),revised.id,refused)).rejects.toMatchObject(refusal);
    expect((await sql<{published_version:number|null;draft_version:number|null;revision:number}>`SELECT published_version,draft_version,revision FROM day_plans WHERE id=${revised.id}::uuid`.execute(db)).rows[0]!).toEqual(before);
    await events.cancel(request(),event.id,{...command(),expected_revision:duty.revision,
      internal_reason:"The duty has moved to another day.",audience_notice:"The workshop is cancelled."});
    // A lost rejection response can be replayed after the competing duty is
    // cancelled. The same command never turns into an accepted publication.
    await expect(f.dayPlans.publish(request(),revised.id,refused)).rejects.toMatchObject(refusal);
    const app=new IsolatedAppHttp();
    try {
      await app.start(source);
      const client=app.session();
      await client.login(f.owner.username,password,f.schoolId);
      const path=`/api/v1/day-plans/${revised.id}/publish`;
      const response=await client.request(path,"POST",refused);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({error:{status:409,code:refusal.response.code,
        detail:refusal.response.message,fields:refusal.response.fields}});
      const mismatch=await client.request(path,"POST",{...refused,expected_revision:refused.expected_revision+1});
      expect(mismatch.status).toBe(409);
      expect(await mismatch.json()).toMatchObject({error:{code:"request_error",detail:"This retry key belongs to a different action."}});
      expect(await client.json(path,"POST",{...command(),expected_revision:saved.revision})).toMatchObject({version:before.draft_version});
    } finally { await app.stop(); }

  },60000);

  it("allows a contained class test in its own subject lesson while refusing a partially overlapping dated period",async()=>{
    const f=await createTeachingSessionFixture(db);
    const events=campusOperationsServices(db).events;
    const subject=await db.insertInto("subjects").values({school_id:f.schoolId,name:"Computing",code:"TEST-DAY",short_name:"Computing"}).returning("id").executeTakeFirstOrThrow();
    await db.updateTable("timetable_slots").set({subject_id:subject.id}).where("id","=",f.slotId).execute();
    const request=()=>teachingRequest(f.owner);
    const command=()=>({school_id:f.schoolId,idempotency_key:randomUUID()});
    const starts_at=`${f.date}T08:15:00.000Z`,ends_at=`${f.date}T08:45:00.000Z`;
    // Legacy Event class tests remain publishable; new assessments use their own editor.
    const test=(await sql<{id:string;revision:number}>`INSERT INTO campus_events(school_id,event_type,subject_id,title,starts_at,ends_at,
      audience_mode,participation_requirement,created_by) VALUES(${f.schoolId}::uuid,'class_test',${subject.id}::uuid,'Computing check',
      ${starts_at}::timestamptz,${ends_at}::timestamptz,'class_sections','mandatory',${f.owner.id}::uuid) RETURNING id,revision`.execute(db)).rows[0]!;
    await sql`INSERT INTO campus_event_class_sections(school_id,event_id,class_section_id)
      VALUES(${f.schoolId}::uuid,${test.id}::uuid,${f.classId}::uuid)`.execute(db);
    await sql`INSERT INTO campus_event_sessions(school_id,event_id,title,session_type,starts_at,ends_at,attendance_mode)
      VALUES(${f.schoolId}::uuid,${test.id}::uuid,'Check','general',${starts_at}::timestamptz,${ends_at}::timestamptz,'none')`.execute(db);
    await events.publish(request(),test.id,{...command(),expected_revision:test.revision});
    const start=()=>f.dayPlans.start(request(),{...command(),class_section_id:f.classId,date:f.date});
    const period:PlanPeriod={subject_id:subject.id,period_number:1,starts_at:"08:10",ends_at:"09:10",title:"Computing lesson",
      slot_type:"class",room:"",teacher_user_id:f.teacher.id,cancelled:false,materials:[]};
    const save=(draft:Awaited<ReturnType<typeof start>>,value:PlanPeriod)=>f.dayPlans.save(request(),draft.id,{...command(),expected_revision:draft.revision,
      periods:[value],notice:"",reason:"Retiming the class"});
    const publish=(draft:Awaited<ReturnType<typeof save>>)=>f.dayPlans.publish(request(),draft.id,{...command(),expected_revision:draft.revision});
    const first=await save(await start(),period);
    expect(await publish(first)).toMatchObject({id:first.id});
    const partial=await save(await start(),{...period,starts_at:"08:30",ends_at:"09:30"});
    await expect(publish(partial)).rejects.toThrow("Computing check");
  },60000);

  it("retains the chosen one-day clock and protects an already started period", async () => {
    const f = await createTeachingSessionFixture(db);
    const date = teachingDay(f.date, 1);
    await db.updateTable("schools").set({ timezone: "Pacific/Kiritimati" }).where("id", "=", f.schoolId).execute();
    const topology = resourceLoanServices(db).topology;
    const campus = await topology.createCampus(f.owner, f.schoolId, {
      name: "Western teaching site", code: "WEST-PLAN", campus_type: "branch", timezone: "Pacific/Honolulu",
    }, teachingRequest(f.owner));
    const at = <T>(time: string, operation: () => Promise<T>) => {
      const instant = `${date}T${time}:00.000Z`;
      return executionEnvironmentStorage.run(createLiveExecutionEnvironment({ institution_id: f.schoolId,
        clock: { now: () => new Date(instant), nowIso: () => instant } }), operation);
    };
    const request = () => teachingRequest(f.owner);
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const start = { class_section_id: f.classId, date, planning_campus_id: campus.id };
    const draft = await at("17:30", () => f.dayPlans.start(request(), { ...command(), ...start }));
    const period: PlanPeriod = { subject_id: null, period_number: 1, starts_at: "08:00", ends_at: "09:00", title: "Western class",
      slot_type: "class", room: "", teacher_user_id: f.teacher.id, cancelled: false, materials: [] };
    const save = (time: string, expected_revision: number, periods: PlanPeriod[]) => at(time, () => f.dayPlans.save(request(), draft.id, {
      ...command(), expected_revision, periods, notice: "", reason: "Reviewed change",
    }));
    const source = await readCampusTermWindow(db, request(), f.schoolId, f.termId, campus.id);
    const narrow = await writeCampusTermWindow(db, request(), f.schoolId, f.termId, campus.id, {
      request_id: randomUUID(), expected_revision: source.revision, expected_term_revision: source.term_revision,
      override: { starts_on: teachingDay(date, 1), ends_on: source.institution_term.ends_on },
    });
    const saved = await save("17:30", draft.revision, [period]);
    expect((await at("17:30", () => f.dayPlans.detail(f.owner, draft.id, f.schoolId))).term_window_issues)
      .toContainEqual(expect.objectContaining({ period_number: 1, campus_name: "Western teaching site" }));
    const publish = () => at("17:30", () => f.dayPlans.publish(request(), draft.id, { ...command(), expected_revision: saved.revision }));
    await expect(publish()).rejects.toThrow("outside the term dates");
    await writeCampusTermWindow(db, request(), f.schoolId, f.termId, campus.id, {
      request_id: randomUUID(), expected_revision: narrow.revision, expected_term_revision: narrow.term_revision, override: null,
    });
    await publish();
    const revision = await at("18:15", () => f.dayPlans.start(request(), { ...command(), class_section_id: f.classId, date }));
    await expect(save("18:15", revision.revision, [{ ...period, title: "Changed after start" }])).rejects.toThrow("already started");
    const response = await at("18:15", () => f.dayPlans.detail(f.owner, draft.id, f.schoolId));
    expect(response.planning_campus_id).toBe(campus.id);
    const expectedClock = { campus_id: campus.id, timezone: "Pacific/Honolulu", starts_at: `${date}T18:00:00.000Z`, ends_at: `${date}T19:00:00.000Z` };
    expect(response.periods[0]).toMatchObject({ title: "Western class", operating_clock: expectedClock });
    expect(response.published_periods[0]).toMatchObject({ title: "Western class", operating_clock: expectedClock });
  });

  it("preserves exact accepted cover and baseline through acknowledgement, draft/save/discard in Live and a captured world", async () => {
    const f = await createTeachingSessionFixture(db), topology = resourceLoanServices(db).topology;
    const timezone = "America/New_York";
    const main = await topology.createCampus(f.owner, f.schoolId, {
      name: "Institution headquarters", code: "HQ", campus_type: "main", is_primary: true, timezone: "UTC",
    }, teachingRequest(f.owner));
    const campus = await topology.createCampus(f.owner, f.schoolId, {
      name: "Teaching campus", code: "TEACH", campus_type: "branch", parent_campus_id: main.id, timezone,
    }, teachingRequest(f.owner));
    const place = await topology.createSpace(f.owner, f.schoolId, { campus_id: campus.id, name: "Seminar 101", code: "S101", kind: "classroom" }, teachingRequest(f.owner));
    const now = `${f.date}T07:30:00.000Z`;
    const run = <T>(operation: () => Promise<T>) => executionEnvironmentStorage.run(createLiveExecutionEnvironment({ institution_id: f.schoolId,
      clock: { now: () => new Date(now), nowIso: () => now } }), operation);
    const live = teachingSessionServices(db);
    const started = await run(() => f.dayPlans.start(teachingRequest(f.owner), { school_id: f.schoolId, class_section_id: f.classId, date: f.date, idempotency_key: randomUUID() }));
    const saved = await run(() => f.dayPlans.save(teachingRequest(f.owner), started.id, { school_id: f.schoolId, expected_revision: started.revision,
      idempotency_key: randomUUID(), notice: "Teaching room", reason: "Explicit place assignment", periods: [{ period_number: 1, starts_at: "08:00", ends_at: "09:00",
        subject_id: null, title: "Fictional programming class", slot_type: "class", room: "Seminar 101", space_id: place.id,
        teacher_user_id: f.teacher.id, cancelled: false, materials: [] }] }));
    const publication = await run(() => f.dayPlans.publish(teachingRequest(f.owner), started.id, { school_id: f.schoolId, expected_revision: saved.revision, idempotency_key: randomUUID() }));
    const detail = await run(() => f.dayPlans.detail(f.owner, started.id, f.schoolId));
    const period = detail.periods[0]!;
    const startsAt = localInstantChoices(f.date, "08:00", timezone)[0]!;
    const endsAt = localInstantChoices(f.date, "09:00", timezone)[0]!;
    expect(period.operating_clock).toMatchObject({ timezone, starts_at: startsAt, ends_at: endsAt, campus_id: campus.id });
    expect((await sql<{ starts_at: Date; ends_at: Date }>`SELECT occurrence.starts_at,occurrence.ends_at
      FROM campus_model_schedule_occurrences occurrence JOIN campus_model_events event ON event.id=occurrence.change_event_id
      WHERE occurrence.school_id=${f.schoolId}::uuid AND event.source_record_id=${started.id}
        AND event.event_type='timetable.day_plan_published' AND occurrence.recorded_until IS NULL`.execute(db)).rows)
      .toEqual([{ starts_at: new Date(startsAt), ends_at: new Date(endsAt) }]);
    await run(() => f.dayPlans.respond(teachingRequest(f.teacher), period.id, { school_id: f.schoolId, expected_revision: period.response_revision,
      idempotency_key: randomUUID(), status: "accepted", source: "app", note: "Reviewed the teaching place." }));
    const cover = await run(() => createAcceptedTeachingCover(db, f));
    const expected = { teacher_user_id: f.otherTeacher.id, source_revision: publication.revision, source_version: publication.version,
      coverage_record_id: cover.id, coverage_status: "accepted", space_id: place.id,
      operating_timezone: timezone, operating_starts_at: new Date(startsAt), operating_ends_at: new Date(endsAt) };
    const effective = async (database: DatabaseService) => (await effectiveSchedule(database, f.schoolId, f.date)).filter(row => row.class_section_id === f.classId);
    expect((await run(() => effective(db)))[0]).toMatchObject(expected);
    const verifyExport = async (database: DatabaseService, present: boolean) => {
      const { core, events, school } = classPracticeServices(database);
      const calendar = new CalendarIntegrationsService(database, school, new AssessmentsService(database, events),
        campusOperationsServices(database).events, new CampusDatesService(database, new CampusDatesModel(core, core, core), core));
      const { body } = await calendar.export(teachingRequest(f.otherTeacher), { portal: "teacher", from: f.date, to: f.date });
      if (!present) {
        expect(body).not.toContain(`UID:period-${period.id}-${f.date}@edura`);
        return;
      }
      const event = body.split("BEGIN:VEVENT").find(value => value.includes(`UID:period-${period.id}-${f.date}@edura`));
      const utc = (instant: string) => instant.replace(/[-:]/g, "").replace(".000Z", "Z");
      expect(event).toContain(`DTSTART:${utc(startsAt)}\r\n`);
      expect(event).toContain(`DTEND:${utc(endsAt)}\r\n`);
    };
    const verifyTimetableCampus = async (database: DatabaseService, dayPlans: DayPlanService, name: string) => {
      expect(await dayPlans.options(f.owner, f.schoolId, f.date)).toMatchObject({
        period_places: expect.arrayContaining([expect.objectContaining({ id: place.id, label: `${name} › Seminar 101 (S101)` })]),
        schedule: expect.arrayContaining([expect.objectContaining({ class_section_id: f.classId,
          teacher_user_id: f.otherTeacher.id, coverage_status: 'accepted', space_id: place.id })]),
      });
      expect(await dayPlans.teacher(f.otherTeacher, f.schoolId, f.date)).toMatchObject({
        campuses: [{ id: campus.id, name }], periods: [expect.objectContaining({ campus_id: campus.id, teacher_user_id: f.otherTeacher.id })],
      });
      expect(await dayPlans.teacherSummary(f.otherTeacher, f.schoolId, f.date, f.date, campus.id)).toMatchObject({
        campus_id: campus.id, campuses: [{ id: campus.id, name }], totals: { periods: 1 },
      });
      expect(await classPracticeServices(database).school.timetableScreen(f.learner.actor, 'day', undefined, f.date)).toMatchObject({
        campuses: [{ id: campus.id, name }], days: [{ periods: [expect.objectContaining({ campus_id: campus.id })] }],
      });
    };
    await run(() => verifyTimetableCampus(db, f.dayPlans, 'Teaching campus'));
    await run(() => verifyExport(db, true));
    expect((await run(() => live.context.sources(db, f.learner.actor, f.date))).sources[0]).toMatchObject({ is_cover: true, scheduled_teacher_id: f.otherTeacher.id });
    const draftCycle = async (database: DatabaseService, dayPlans: DayPlanService) => {
      const opened = await dayPlans.start(teachingRequest(f.owner), { school_id: f.schoolId, class_section_id: f.classId, date: f.date, idempotency_key: randomUUID() });
      const read = await dayPlans.detail(f.owner, opened.id, f.schoolId);
      const rows = read.periods.map(row => ({ ...comparable(row), space_id: row.space_id ?? null }));
      expect((await effective(database))[0]).toMatchObject(expected);
      const baseline = (await sql<{ baseline_hash: string }>`SELECT baseline_hash FROM day_plan_versions WHERE plan_id=${opened.id}::uuid AND version=${read.draft_version}`.execute(database)).rows[0]!;
      expect(baseline.baseline_hash).toBe(hash(await effective(database)));
      const change = await dayPlans.save(teachingRequest(f.owner), opened.id, { school_id: f.schoolId, expected_revision: opened.revision,
        idempotency_key: randomUUID(), notice: "Draft only", reason: "Review future route context", periods: rows });
      expect((await effective(database))[0]).toMatchObject(expected);
      expect(baseline.baseline_hash).toBe(hash(await effective(database)));
      await dayPlans.discard(teachingRequest(f.owner), opened.id, { school_id: f.schoolId, expected_revision: change.revision, idempotency_key: randomUUID() });
      expect((await effective(database))[0]).toMatchObject(expected);
      expect((await sql<{ published_revision: number }>`SELECT published_revision FROM day_plan_versions WHERE plan_id=${opened.id}::uuid AND version=${publication.version}`.execute(database)).rows[0]?.published_revision).toBe(publication.revision);
    };
    await run(() => draftCycle(db, f.dayPlans));
    const liveRevision = (await sql<{ revision: number }>`SELECT revision FROM day_plans WHERE id=${started.id}::uuid`.execute(db)).rows[0]!.revision;
    const assigned = await run(async () => {
      const roles = new AccessRolesService(db);
      const profile = await db.selectFrom("staff_profiles").select("id").where("school_id", "=", f.schoolId)
        .where("user_id", "=", f.otherTeacher.id).executeTakeFirstOrThrow();
      const role = await roles.save(f.owner, f.schoolId, { name: "Manage teaching campus dates", context_kind: "campus",
        permissions: ["schedule.campus.terms.manage"] });
      return roles.assign(f.owner, f.schoolId, { role_id: role.id, staff_profile_id: profile.id, scope_id: campus.id, scope_kind: "campus", starts_on: f.date });
    });
    if (!target) return;
    const store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3), opened: DatabaseService[] = [], namespaces: string[] = [];
    try {
      const snapshot = await store.capture(f.schoolId, now); await initializeSimulationResources(store.pool);
      expect(snapshot.catalogue.tables.find(table => table.name === "day_plan_versions")?.columns).toContain("published_revision");
      const open = async () => {
        const runId = randomUUID(), scenarioId = randomUUID(), namespace = `scenario:${scenarioId}:run:${runId}` as const;
        const branch = await createSimulationBranch(store.pool, snapshot, { run_id: runId, school_id: f.schoolId, scenario_id: scenarioId, namespace_id: namespace });
        const driver = new SimulationBranchDriver(store.pool, branch, snapshot), compiler = new PostgresDialect({ pool: store.pool });
        const database = new Kysely<Database>({ dialect: { createDriver: () => driver, createAdapter: () => compiler.createAdapter(),
          createQueryCompiler: () => compiler.createQueryCompiler(), createIntrospector: connection => compiler.createIntrospector(connection) } }) as DatabaseService;
        opened.push(database); namespaces.push(namespace);
        const environment = simulationRequestEnvironment({ institution_id: f.schoolId, scenario_id: scenarioId, run_id: runId, virtual_now: now,
          source_snapshot_ref: `sha256:${snapshot.content_hash}`, manifest_ref: "publication-revision-actual-cow", checked_at: now });
        const resources = new SimulationResourceStore(store.pool, environment), effects = new ExecutionEffectRouter();
        effects.bindSimulationSinks({ environment, sinks: EXECUTION_EFFECT_KINDS.map(kind => resources.sink(kind)) });
        bindSimulationResources({ environment, artifacts: resources, effects, effectReplay: resources });
        const teaching = teachingSessionServices(database);
        return { database, dayPlans: new DayPlanService(database, teaching.events, classPracticeServices(database).school, createStaffCoverageReconciliationTestDouble(), teaching.planning, teaching.core),
          run: <T>(operation: () => Promise<T>) => executionEnvironmentStorage.run(environment, operation) };
      };
      const world = await open(), sibling = await open(); await world.run(() => draftCycle(world.database, world.dayPlans));
      await world.run(async () => {
        await world.database.updateTable('institution_campuses').set({ name: 'Branch teaching campus', timezone: 'America/Los_Angeles' })
          .where('school_id', '=', f.schoolId).where('id', '=', campus.id).execute();
        await verifyTimetableCampus(world.database, world.dayPlans, 'Branch teaching campus');
        await verifyExport(world.database, true);
        expect((await effective(world.database))[0]).toMatchObject(expected);
      });
      await world.run(async () => {
        const req = teachingRequest(f.owner);
        const appointee = teachingRequest(f.otherTeacher);
        expect(await readCampusPolicyAccess(world.database, f.otherTeacher, f.schoolId)).toMatchObject({
          campuses: [{ id: campus.id, term_windows: true, qr_check_in: false }],
        });
        const source = await readCampusTermWindow(world.database, appointee, f.schoolId, f.termId, campus.id);
        const nextDay = new Date(Date.parse(f.date + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
        await writeCampusTermWindow(world.database, appointee, f.schoolId, f.termId, campus.id, {
          request_id: randomUUID(), expected_revision: source.revision, expected_term_revision: source.term_revision,
          override: { starts_on: nextDay, ends_on: source.institution_term.ends_on },
        });
        const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
        const draft = await world.dayPlans.start(req, { ...command(), class_section_id: f.classId, date: f.date });
        const before = await world.dayPlans.detail(f.owner, draft.id, f.schoolId);
        expect(before.term_window_issues).toEqual([]);
        const original = before.periods.map(comparable);
        const revised = await world.dayPlans.save(req, draft.id, { ...command(), expected_revision: draft.revision,
          periods: original.map(row => ({ ...row, starts_at: "08:05" })), reason: "Test a new campus visit", notice: "" });
        expect((await world.dayPlans.detail(f.owner, draft.id, f.schoolId)).term_window_issues)
          .toEqual([expect.objectContaining({ period_number: 1, campus_name: 'Branch teaching campus' })]);
        await expect(world.dayPlans.publish(req, draft.id, { ...command(), expected_revision: revised.revision }))
          .rejects.toThrow('outside the term dates');
        const corrected = await world.dayPlans.save(req, draft.id, { ...command(), expected_revision: revised.revision,
          periods: original.map(row => ({ ...row, cancelled: true })), reason: "Cancel the existing period", notice: "" });
        await world.dayPlans.publish(req, draft.id, { ...command(), expected_revision: corrected.revision });
        expect((await effective(world.database))[0]).toMatchObject({ cancelled: true });
        await verifyExport(world.database, false);
        await world.database.updateTable("staff_responsibility_assignments").set({ status: "revoked" })
          .where("id", "=", assigned.id).execute();
        await expect(readCampusTermWindow(world.database, appointee, f.schoolId, f.termId, campus.id)).rejects.toThrow("appointment");
      });
      expect(await run(() => readCampusTermWindow(db, teachingRequest(f.owner), f.schoolId, f.termId, campus.id)))
        .toMatchObject({ revision: 0, override: null });
      expect(await sibling.run(() => readCampusTermWindow(sibling.database, teachingRequest(f.owner), f.schoolId, f.termId, campus.id)))
        .toMatchObject({ revision: 0, override: null });
      for (const selected of [{ run, database: db }, sibling]) {
        expect(await selected.run(() => readCampusPolicyAccess(selected.database, f.otherTeacher, f.schoolId)))
          .toMatchObject({ campuses: [{ id: campus.id, term_windows: true, qr_check_in: false }] });
      }
      await run(() => verifyTimetableCampus(db, f.dayPlans, 'Teaching campus'));
      await sibling.run(() => verifyTimetableCampus(sibling.database, sibling.dayPlans, 'Teaching campus'));
      await run(() => verifyExport(db, true));
      await sibling.run(() => verifyExport(sibling.database, true));
      expect((await run(() => effective(db)))[0]).toMatchObject(expected);
      expect((await sibling.run(() => effective(sibling.database)))[0]).toMatchObject(expected);
      expect((await sql<{ revision: number }>`SELECT revision FROM day_plans WHERE id=${started.id}::uuid`.execute(db)).rows[0]?.revision).toBe(liveRevision);
      expect((await sibling.run(() => sql<{ revision: number }>`SELECT revision FROM day_plans WHERE id=${started.id}::uuid`.execute(sibling.database))).rows[0]?.revision).toBe(liveRevision);
    } finally { namespaces.forEach(unbindSimulationResources); await Promise.all(opened.map(database => database.destroy())); await store.pool.end(); }
  }, 120_000);
});
