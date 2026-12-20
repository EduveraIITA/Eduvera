import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Kysely, PostgresDialect } from "kysely";
import type { Database } from "../src/database/types.js";
import type { ExecutionDataPlaneScope } from "../src/database/execution-data-plane.js";
import { SimulationSnapshotStore } from "../src/database/simulation-snapshot-store.js";
import { createSimulationBranch, SimulationBranchDriver } from "../src/database/simulation-branch.driver.js";
import { simulationRequestEnvironment } from "../src/database/simulation-world.service.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { GovernanceService } from "../src/governance/governance.service.js";
import { RequestsService } from "../src/requests/requests.service.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import { DatabaseService } from "../src/database/database.service.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { resourceLoanServices } from "./resource-loans.test-support.js";
import { teachingDay, teachingRequest } from "./teaching-sessions.test-support.js";
import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

describe.runIf(process.env.TEST_DATABASE_ISOLATED === "true")("Calendar export and Governance over compiled HTTP", () => {
  let db: DatabaseService;
  const app = new IsolatedAppHttp();
  const password = "Synthetic-Calendar-" + randomUUID();
  let fixture: Awaited<ReturnType<typeof createClassPracticeFixture>>;
  beforeAll(async () => {
    db = new DatabaseService();
    fixture = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    await app.start(requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL));
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  it("exports published campus dates and visible timetable slots while denying unsupported scopes", async () => {
    const f = fixture, owner = app.session(), learner = app.session(), otherTeacher = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    await otherTeacher.login(f.otherTeacher.username, password, f.schoolId);
    const tomorrow = new Date(f.date + "T00:00:00Z");
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const nextDay = tomorrow.toISOString().slice(0, 10);
    const weekday = tomorrow.getUTCDay() || 7;
    const root = `/api/v1/schools/${f.schoolId}/campus-dates`;
    const published = await owner.json<{ id: string }>(root, "POST", {
      title: "Winter Science Showcase", starts_on: f.date, ends_on: f.date, idempotency_key: randomUUID(),
    });
    await db.insertInto("timetable_slots").values({ class_section_id: f.classId, term_id: f.termId,
      teacher_user_id: f.teacher.id, weekday, title: "Science workshop", period_number: 1,
      starts_at: "12:00", ends_at: "12:30", slot_type: "activity",
    }).execute();
    const path = `/api/v1/calendar-connections/export.ics?from=${f.date}&to=${nextDay}&portal=`;
    const exported = await owner.request(path + "principal");
    expect(exported.status, await exported.clone().text()).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/calendar");
    const text = await exported.text();
    expect(text).toContain("SUMMARY:Winter Science Showcase\r\n");
    expect(text).toContain("SUMMARY:Science workshop");
    expect(text).toContain(`DTSTART:${nextDay.replaceAll("-", "")}T120000Z\r\n`);
    expect(text).toContain(`UID:campus-date-${published.id}@thatcampus\r\n`);
    expect(text).toContain(`DTEND;VALUE=DATE:${nextDay.replaceAll("-", "")}\r\n`);
    expect(await (await learner.request(path + `student&student_id=${f.learner.id}`)).text()).toContain("SUMMARY:Science workshop");
    const unrelated = await otherTeacher.request(path + "teacher");
    expect(unrelated.status, await unrelated.clone().text()).toBe(200);
    expect(await unrelated.text()).not.toContain("SUMMARY:Science workshop");
    expect((await owner.request(path + "teacher")).status).toBe(403);
    expect((await owner.request(path + `student&student_id=${f.learner.id}`)).status).toBe(403);
    expect(await owner.json("/api/v1/calendar-connections?portal=principal")).toMatchObject({ subscription_available: false });
    const sessions = `/api/v1/calendar-connections/sessions?from=${f.date}&to=${nextDay}&portal=`;
    expect(await owner.json(sessions+"principal")).toMatchObject({sessions:[expect.objectContaining({title:expect.stringContaining("Science workshop")})]});
    expect(await learner.json(sessions+`student&student_id=${f.learner.id}`)).toMatchObject({sessions:[expect.objectContaining({title:expect.stringContaining("Science workshop")})]});
    expect(await otherTeacher.json(sessions+"teacher")).toMatchObject({sessions:[]});
    expect((await owner.request(sessions+"teacher")).status).toBe(403);
    const register = `/api/v1/attendance-registers/${f.classId}`;
    const report= await owner.request(register+`/report/?from=${f.date}&to=${f.date}&format=json`);
    expect(report.status,await report.clone().text()).toBe(200);
    expect(await report.json()).toMatchObject({summary:{total:0},learners:expect.arrayContaining([expect.objectContaining({total:0,percentage:null})])});
    const csv = await owner.request(register+`/report/?from=${f.date}&to=${f.date}&format=csv`);
    expect(csv.status,await csv.clone().text()).toBe(200);
    expect(await csv.text()).toContain("Attendance %");
    const paper = await owner.request(register+`/paper/?date=${f.date}&format=pdf`);
    expect(paper.status,await paper.clone().text()).toBe(200);
    const paperPdf=Buffer.from(await paper.arrayBuffer());
    expect(paperPdf.subarray(0,4).toString()).toBe("%PDF");
    if (process.env.COMPLETENESS_ARTIFACT_DIR) writeFileSync(join(process.env.COMPLETENESS_ARTIFACT_DIR,"synthetic-paper-register.pdf"),paperPdf);
    expect((await learner.request(register+`/paper/?date=${f.date}&format=pdf`)).status).toBe(403);

  });

  it("exports the accepted room clock across midnight and after a campus clock change", async () => {
    const f = fixture, owner = app.session(), learner = app.session(), teacher = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    await teacher.login(f.teacher.username, password, f.schoolId);
    const topology = resourceLoanServices(db).topology, request = teachingRequest(f.owner);
    const main = await topology.createCampus(f.owner, f.schoolId, {
      name: "Institution headquarters", code: "HQ", campus_type: "main", is_primary: true, timezone: "UTC",
    }, request);
    const campus = await topology.createCampus(f.owner, f.schoolId, {
      name: "Pacific teaching site", code: "PAC", campus_type: "branch", parent_campus_id: main.id, timezone: "Pacific/Honolulu",
    }, request);
    const room = await topology.createSpace(f.owner, f.schoolId, {
      campus_id: campus.id, name: "Pacific seminar room", code: "PAC-01", kind: "classroom",
    }, request);
    const date = teachingDay(f.date, 3);
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const draft = await owner.json<{ id: string; revision: number }>("/api/v1/day-plans/", "POST", {
      ...command(), date, class_section_id: f.classId,
    });
    const saved = await owner.json<{ revision: number }>(`/api/v1/day-plans/${draft.id}/save/`, "POST", {
      ...command(), expected_revision: draft.revision, reason: "Test a cross-date publication", notice: "", periods: [{
        period_number: 1, starts_at: "23:00", ends_at: "23:45", title: "Pacific seminar", slot_type: "class",
        room: room.name, space_id: room.id, teacher_user_id: f.teacher.id, cancelled: false, materials: [],
      }],
    });
    await owner.json(`/api/v1/day-plans/${draft.id}/publish/`, "POST", { ...command(), expected_revision: saved.revision });
    const recurringDate = teachingDay(f.date, 5);
    const recurrence = { starts_on: recurringDate, ends_on: teachingDay(recurringDate, 6) };
    const recurring = await owner.json<{ id: string; revision: number }>("/api/v1/schedule-planning/drafts/", "POST", {
      ...command(), ...recurrence, class_section_id: f.classId, term_id: f.termId,
    });
    const recurringSaved = await owner.json<{
      revision: number;
    }>(`/api/v1/schedule-planning/${recurring.id}/save/`, "POST", {
      ...command(), ...recurrence, expected_revision: recurring.revision, periods: [{
        id: randomUUID(), weekday: new Date(recurringDate + "T12:00:00Z").getUTCDay() || 7, period_number: 1,
        starts_at: "23:00", ends_at: "23:45", title: "Pacific recurring seminar", slot_type: "class",
        room: room.name, space_id: room.id, teacher_user_id: f.teacher.id, subject_id: null,
      }],
    });
    await owner.json(`/api/v1/schedule-planning/${recurring.id}/publish/`, "POST",
      { ...command(), expected_revision: recurringSaved.revision });
    const calendar = async (session: typeof owner, portal: string, civilDate = date, title = "Pacific seminar") => {
      const response = await session.request(`/api/v1/calendar-connections/export.ics?from=${civilDate}&to=${civilDate}&portal=` + portal);
      const text = await response.text();
      expect(response.status, text).toBe(200);
      const period = text.split("BEGIN:VEVENT").find(event => event.includes(`SUMMARY:${title}`));
      const next = teachingDay(civilDate, 1).replaceAll("-", "");
      expect(period).toContain(`DTSTART:${next}T090000Z\r\n`);
      expect(period).toContain(`DTEND:${next}T094500Z\r\n`);
      return period?.match(/UID:[^\r]+/)?.[0];
    };
    const uid = await calendar(owner, "principal");
    expect(uid).toContain("@edura");
    expect(await calendar(teacher, "teacher")).toBe(uid);
    expect(await calendar(learner, `student&student_id=${f.learner.id}`)).toBe(uid);
    const recurringUid = await calendar(owner, "principal", recurringDate, "Pacific recurring seminar");
    expect(recurringUid).toContain("@edura");
    await db.updateTable("institution_campuses").set({ timezone: "Pacific/Kiritimati" })
      .where("school_id", "=", f.schoolId).where("id", "=", campus.id).execute();
    expect(await calendar(owner, "principal")).toBe(uid);
    expect(await calendar(owner, "principal", recurringDate, "Pacific recurring seminar")).toBe(recurringUid);
  });

  it("publishes and removes an exact campus teaching closure with scoped effects and replay", async () => {
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const owner = app.session(), staff = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await staff.login(f.otherTeacher.username, password, f.schoolId);
    const topology = resourceLoanServices(db).topology, request = teachingRequest(f.owner);
    const main = await topology.createCampus(f.owner, f.schoolId, {
      name: "Open main campus", code: "MAIN", campus_type: "main", is_primary: true, timezone: "Asia/Kolkata",
    }, request);
    const site = await topology.createCampus(f.owner, f.schoolId, {
      name: "Pacific campus", code: "PAC", campus_type: "branch", parent_campus_id: main.id, timezone: "Pacific/Honolulu",
    }, request);
    const date = teachingDay(f.date, 6), weekday = new Date(date + "T12:00:00Z").getUTCDay() || 7;
    const term = await db.selectFrom("academic_terms").select("academic_year").where("id", "=", f.termId).executeTakeFirstOrThrow();
    const sibling = await db.insertInto("class_sections").values({
      school_id: f.schoolId, academic_year: term.academic_year, grade: "8", section: "B",
    }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("class_campus_placements").values([
      { school_id: f.schoolId, class_section_id: f.classId, campus_id: site.id, effective_from: date },
      { school_id: f.schoolId, class_section_id: sibling.id, campus_id: main.id, effective_from: date },
    ]).execute();
    await db.insertInto("timetable_slots").values([
      { class_section_id: f.classId, term_id: f.termId, weekday, period_number: 1, starts_at: "11:00", ends_at: "11:30",
        title: "Pacific teaching", slot_type: "class", teacher_user_id: f.teacher.id },
      { class_section_id: sibling.id, term_id: f.termId, weekday, period_number: 1, starts_at: "11:00", ends_at: "11:30",
        title: "Main campus teaching", slot_type: "class" },
    ]).execute();
    const { sql } = await import("kysely");
    await sql`INSERT INTO attendance_registers(school_id,class_section_id,term_id,date,state)
      VALUES(${f.schoolId}::uuid,${sibling.id}::uuid,${f.termId}::uuid,${date}::date,'submitted')`.execute(db);
    const root = "/api/v1/principal/calendar/closures/";
    const create = { school_id: f.schoolId, campus_id: site.id, expected_campus_revision: site.revision,
      term_id: f.termId, starts_on: date, ends_on: date, label: "Pacific teaching closure", reason: "Synthetic urgent work",
      kind: "emergency_closure", idempotency_key: randomUUID() };
    expect((await staff.request(root, "POST", create)).status).toBe(403);
    expect((await owner.request(root, "POST", { ...create, campus_id: randomUUID() })).status).toBe(404);
    expect((await owner.request(root, "POST", { ...create, school_id: fixture.schoolId })).status).toBe(404);
    expect((await owner.request(root, "POST", { ...create, expected_campus_revision: site.revision + 1 })).status).toBe(409);
    const protectedCampus = await owner.request(root, "POST", { ...create, campus_id: main.id, expected_campus_revision: main.revision });
    expect(protectedCampus.status, (await protectedCampus.text()) + app.failureDiagnostics()).toBe(409);
    const published = await owner.json<{ results: Array<{ id: string; revision: number; campus_id: string }> }>(root, "POST", create);
    const closure = published.results[0]!;
    expect(closure).toMatchObject({ campus_id: site.id, revision: 1 });
    expect(await owner.json(root, "POST", create)).toEqual(published);
    expect((await owner.request(root, "POST", { ...create, label: "Altered request" })).status).toBe(409);
    const timetable = async () => (await sql<{ title: string }>`SELECT title FROM effective_school_schedule(${f.schoolId}::uuid,${date}::date) ORDER BY title`.execute(db))
      .rows.map(row => row.title);
    expect(await timetable()).toEqual(["Main campus teaching"]);
    const settings = `/api/v1/schedule-planning?term_id=${f.termId}`;
    expect(await owner.json(settings)).toMatchObject({ campus_closures: [expect.objectContaining({ id: closure.id, campus_id: site.id, date })] });
    const outbox = await db.selectFrom("event_outbox").select(["notification_user_ids", "payload"])
      .where("school_id", "=", f.schoolId).where("aggregate_id", "=", closure.id).execute();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.notification_user_ids.sort()).toEqual([f.teacher.id, f.learner.actor.id, f.secondLearner.actor.id, f.guardian.id].sort());
    const remove = { school_id: f.schoolId, campus_id: site.id, expected_campus_revision: site.revision,
      closure_id: closure.id, expected_revision: closure.revision, reason: "The building reopened", idempotency_key: randomUUID() };
    expect((await owner.request(root + date + "/", "DELETE", { ...remove, closure_id: randomUUID() })).status).toBe(409);
    const removed = await owner.json(root + date + "/", "DELETE", remove);
    expect(removed).toMatchObject({ deleted: true, date, campus_id: site.id, id: closure.id, revision: 2 });
    expect(await owner.json(root + date + "/", "DELETE", remove)).toEqual(removed);
    expect(await timetable()).toEqual(["Main campus teaching", "Pacific teaching"]);
    expect(await owner.json(settings)).toMatchObject({ campus_closures: [] });
    expect(await db.selectFrom("campus_model_events").select("event_type").where("school_id", "=", f.schoolId)
      .where("source_record_id", "=", closure.id).orderBy("journal_sequence").execute()).toEqual([
        { event_type: "calendar.closure_created" }, { event_type: "calendar.closure_removed" },
      ]);
  });

  it("keeps the same founder person and operating areas after a self-appointment draft", async () => {
    const owner = app.session(), f = fixture;
    await owner.login(f.owner.username, password, f.schoolId);
    const path = `/api/v1/schools/${f.schoolId}/governance`;
    await owner.json(path + "/workspace/");
    const source = await db.selectFrom("staff_profiles").select("person_id").where("school_id", "=", f.schoolId)
      .where("user_id", "=", f.owner.id).executeTakeFirstOrThrow();
    const people = await db.selectFrom("school_people").select("id").where("school_id", "=", f.schoolId).execute();
    type Workspace = { areas: { key: string }[] };
    const before = await owner.json<Workspace>("/api/v1/workspace/");
    await owner.json(path + "/authority/draft/", "POST", {
      legal_operator_name: "Synthetic school operator", lead_officeholder_name: "Synthetic founder",
      lead_is_current_user: true, authority_basis_title: "Synthetic governance source", authority_reference: "SYNTHETIC-ONLY",
    });
    expect(await db.selectFrom("institution_governance_appointments").select(["person_id", "linked_user_id"])
      .where("school_id", "=", f.schoolId).where("linked_user_id", "=", f.owner.id).execute())
      .toEqual([{ person_id: source.person_id, linked_user_id: f.owner.id }]);
    expect(await db.selectFrom("school_people").select("id").where("school_id", "=", f.schoolId).execute()).toHaveLength(people.length);
    const after = await owner.json<Workspace>("/api/v1/workspace/");
    expect(after.areas.map(area => area.key).sort()).toEqual(before.areas.map(area => area.key).sort());
  });

  it("activates applicable school templates from a fresh profile and counts the exact reviewed publication", async () => {
    const f = fixture, owner = app.session(), root = `/api/v1/schools/${f.schoolId}/governance`;
    await owner.login(f.owner.username, password, f.schoolId);
    type Workspace = { timezone: string; profile: { revision: number; capability_packs: string[] }; metrics: Record<string, number> };
    const load = () => owner.json<Workspace>(root + "/workspace/");
    const original = await load();
    const institution = await db.selectFrom("schools").select("timezone").where("id", "=", f.schoolId).executeTakeFirstOrThrow();
    expect(original.timezone).toBe(institution.timezone);
    expect(original.profile.capability_packs).toEqual([]);
    expect(original.metrics.applicable).toBe(0);
    const input = {
      institution_kind: "school", country_code: "IN", state_code: "", district: "",
      management_kind: "trust_society", delivery_mode: "in_person", education_levels: ["primary"], regulator_codes: [],
      capability_packs: [], recognition_reference: "", affiliation_reference: "", residential: true, transport_provided: true,
      minors_enrolled: true, staff_count_band: "0_9", reviewed_on: null, review_note: "",
    };
    await owner.json(root + "/profile/", "PATCH", { ...input, expected_revision: original.profile.revision });
    expect((await load()).metrics).toMatchObject({ applicable: 13, in_review: 0, published: 0 });
    const draft = await owner.json<{ id: string; revision: number }>(root + "/policies/attendance_register/draft/", "POST", {
      title: "Attendance certification", summary: "Synthetic attendance policy for this isolated school.",
      body_markdown: "The administrative reviewer verifies the exact class register and retains correction evidence.",
      audience_roles: ["admin", "staff"], requires_acknowledgement: true, effective_on: null, review_due_on: null, source_note: "",
    });
    const version = `${root}/policy-versions/${draft.id}`;
    const review = await owner.json<{ revision: number }>(version + "/submit/", "POST", { expected_revision: draft.revision });
    expect((await load()).metrics).toMatchObject({ applicable: 13, in_review: 1, published: 0 });
    await owner.json(version + "/review/", "POST", {
      expected_revision: review.revision, decision: "publish", note: "Checked wording against the synthetic procedure.",
      override_reason: "The isolated school has only one active administrator.",
    });
    const published = await load();
    expect(published.metrics).toMatchObject({ applicable: 13, in_review: 0, published: 1 });
    const teacher = app.session(), learner = app.session();
    await teacher.login(f.teacher.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    const library = await owner.json<{policies:{id:string;revision:number}[]}>(root + "/policies/");
    const policy = library.policies.find(row=>row.id===draft.id)!;
    expect(policy).toBeDefined();
    type WorkView = {today:{attention:{total:number}},work:{items:{id:string;href:string;due_at:string|null}[]}};
    const workspace = (session: typeof owner) => session.json<WorkView>("/api/v1/workspace/");
    const policyTask = (view: WorkView) => view.work.items.filter(item => item.href.startsWith("/more/policies?") && item.href.includes(draft.id));
    const ownerBefore = await workspace(owner);
    expect(policyTask(ownerBefore)).toEqual([expect.objectContaining({
      href: `/more/policies?policy=${draft.id}&policy_revision=${policy.revision}`, due_at: null,
    })]);
    expect(policyTask(await workspace(teacher))).toHaveLength(1);
    expect(policyTask(await workspace(learner))).toEqual([]);
    await owner.json(version + "/acknowledgements/", "POST", { acknowledgement_text: "Synthetic recipient acknowledges the exact policy." });
    const ownerAfter = await workspace(owner);
    expect(policyTask(ownerAfter)).toEqual([]);
    expect(ownerAfter.today.attention.total).toBe(ownerBefore.today.attention.total - 1);
    expect(policyTask(await workspace(teacher))).toHaveLength(1);

    await owner.json(root + "/profile/", "PATCH", { ...input, country_code: "GB", expected_revision: published.profile.revision });
    expect((await load()).metrics).toMatchObject({ applicable: 0, in_review: 0, published: 0 });
  });
  it.runIf(Boolean(process.env.POLICY_WORK_WORLD_TARGET))("acknowledges a personally addressed policy only in the selected world", async () => {
    const f = fixture, now = new Date().toISOString();
    const source = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    const target = requireIsolatedTestDatabaseUrl(process.env.POLICY_WORK_WORLD_TARGET);
    const version = await db.selectFrom("institution_policy_versions").select(["id","revision"])
      .where("school_id","=",f.schoolId).where("title","=","Attendance certification")
      .where("status","=","published").executeTakeFirstOrThrow();
    const teacher = { ...f.teacher, active_school_id:f.schoolId };
    const runId = randomUUID(), scenarioId = randomUUID(), namespace = `scenario:${scenarioId}:run:${runId}` as const;
    const store = new SimulationSnapshotStore(source,target,2);
    try {
      const snapshot = await store.capture(f.schoolId,now);
      const branch = await createSimulationBranch(store.pool,snapshot,{run_id:runId,school_id:f.schoolId,scenario_id:scenarioId,namespace_id:namespace});
      const driver = new SimulationBranchDriver(store.pool,branch,snapshot), compiler = new PostgresDialect({pool:store.pool});
      const world = new Kysely<Database>({dialect:{
        createDriver:()=>driver,createAdapter:()=>compiler.createAdapter(),createQueryCompiler:()=>compiler.createQueryCompiler(),
        createIntrospector:connection=>compiler.createIntrospector(connection),
      }}) as DatabaseService;
      const environment = simulationRequestEnvironment({institution_id:f.schoolId,scenario_id:scenarioId,run_id:runId,virtual_now:now,
        source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:"policy-work-test",checked_at:now});
      try {
        await executionEnvironmentStorage.run(environment,async()=>{
          const requests = new RequestsService(world,undefined,{current:()=>environment} as ExecutionDataPlaneScope);
          const policyItems = async () => (await requests.workspaceItems(teacher,{
            school_id:f.schoolId,school_name:"Synthetic school",timezone:"Asia/Kolkata",
            environment_namespace_id:namespace,recorded_at:now,membership_roles:["staff"],relationships:[],assignments:[],
          })).filter(item=>item.kind==="policy_acknowledgement");
          expect(await policyItems()).toEqual([expect.objectContaining({source_id:version.id,source_revision:version.revision})]);
          const governance = new GovernanceService(world,new SchoolEventService(world));
          await governance.acknowledge(teacher,f.schoolId,version.id,{acknowledgement_text:"Synthetic run-only acknowledgment."});
          expect(await policyItems()).toEqual([]);
        });
        const live = app.session();
        await live.login(teacher.username,password,f.schoolId);
        const work = await live.json<{work:{items:{href:string}[]}}>("/api/v1/workspace/");
        expect(work.work.items.filter(item=>item.href===`/more/policies?policy=${version.id}&policy_revision=${version.revision}`)).toHaveLength(1);
        expect(await db.selectFrom("institution_policy_acknowledgements").select("id")
          .where("policy_version_id","=",version.id).where("user_id","=",teacher.id).execute()).toEqual([]);
      } finally { await world.destroy(); }
    } finally { await store.pool.end(); }
  },120_000);
});
