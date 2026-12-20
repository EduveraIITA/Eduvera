import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { AuthenticatedRequest } from "../src/common/request.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { learningOfferingServices } from "./learning-offerings.test-support.js";
import { createRestrictedCareContinuityFixture } from "./restricted-care-continuity.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/care_wellbeing_unused_test";
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 4 }) }) }) as DatabaseService;
afterAll(() => db.destroy());

describe.runIf(enabled)("college canonical learner protected wellbeing", () => {
  it("uses current offering people and separate dated handlers, keeping exact intake, case, and closure authority", async () => {
    const f = await createRestrictedCareContinuityFixture(db), services = learningOfferingServices(db);
    const { run, schoolId: root, service: care } = f;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(f.now));
    const team = (user_id: string) => ({ care_kind: "learner_wellbeing", user_id, role_kind: "counsellor", route_kind: "primary", valid_from: today, valid_until: null });
    await expect(run(() => care.assignTeamMember(f.owner, root, team(f.successor.id)))).rejects.toThrow(/college profile/);
    await sql`UPDATE institution_regulatory_profiles SET institution_kind='college',education_levels=ARRAY['undergraduate'],capability_packs=ARRAY['india_college_core'],minors_enrolled=false WHERE school_id=${root}::uuid`.execute(db);
    const request = { authUser: f.owner, requestId: randomUUID(), headers: {}, ip: "127.0.0.1" } as AuthenticatedRequest;
    const createPerson = async (name: string) => {
      const created = await run(() => services.people.create(request, root, { first_name: name, idempotency_key: randomUUID() }));
      return run(() => services.people.detail(f.owner, root, created.id));
    };
    const learner = await createPerson("Fictional engineering learner"), outside = await createPerson("Fictional different course learner"), unrelated = await createPerson("Fictional unregistered campus person");
    const teacherPerson = (userId: string) => db.selectFrom("staff_profiles as staff").innerJoin("school_people as person", "person.id", "staff.person_id").select(["person.id", "person.revision"]).where("staff.school_id", "=", root).where("staff.user_id", "=", userId).executeTakeFirstOrThrow();
    const reference = (person: { id: string; revision: number }) => ({ id: person.id, expected_revision: person.revision });
    const create = async (name: string, participant: typeof learner, userId: string) => {
      const teacher = await teacherPerson(userId);
      return run(() => services.offerings.create(f.owner, { command_id: randomUUID(), offering_id: randomUUID(), name, participants: [reference(participant)], instructor: reference(teacher), starts_on: today }));
    };
    await create("Engineering design", learner, f.reporter.id);
    await create("Mechanical systems", outside, f.alternate.id);
    const adultIntake = (personId: string | null) => f.intake({ care_kind: "learner_wellbeing", learner_person_id: personId, details: "Fictional adult learner has requested a confidential consultation about workload and personal wellbeing.", source_kind: "student_report" });
    expect((await run(() => care.workspace(f.owner, root))).adult_routes).toEqual({ primary: 0, alternate: 0 });
    await expect(run(() => care.openCase(f.reporter, root, adultIntake(learner.id)))).rejects.toThrow(/Primary protected recipient is not configured/);
    await run(() => care.assignTeamMember(f.owner, root, team(f.successor.id)));
    await run(() => care.assignTeamMember(f.owner, root, team(f.admin.id)));
    expect((await run(() => care.searchLearners(f.reporter, root, { search: "Fictional" }))).learners).toEqual([{ id: learner.id, name: "Fictional engineering learner", offering_name: "Engineering design" }]);
    expect((await run(() => care.learnerOptions(f.successor, root))).learners.map(person => person.id)).toEqual(expect.arrayContaining([learner.id, outside.id]));
    expect((await run(() => care.learnerOptions(f.reporter, root, "", 1, outside.id))).learners).toEqual([]);
    expect((await run(() => care.learnerOptions(f.reporter, root, "", 1, learner.id))).learners).toHaveLength(1);
    for (const personId of [outside.id, unrelated.id, randomUUID()]) {
      await expect(run(() => care.openCase(f.reporter, root, adultIntake(personId)))).rejects.toThrow(/currently authorized learner/);
    }
    await expect(run(() => care.openCase(f.reporter, root, { ...adultIntake(learner.id), source_kind: "child_disclosure" }))).rejects.toThrow();
    await expect(run(() => care.openCase(f.reporter, root, { ...adultIntake(learner.id), student_id: randomUUID() }))).rejects.toThrow();
    const input = adultIntake(learner.id), opened = await run(() => care.openCase(f.reporter, root, input));
    expect(await run(() => care.openCase(f.reporter, root, input))).toEqual(opened);
    expect((await run(() => care.caseDetail(f.reporter, root, opened.id))).access).toEqual({ assignment_role: "reporter", access_level: "intake_only" });
    const detail = await run(() => care.caseDetail(f.successor, root, opened.id));
    expect(detail.case).toMatchObject({ care_kind: "learner_wellbeing", student_id: null, learner_person_id: learner.id, subject_name: "Fictional engineering learner", owner_user_id: f.successor.id });
    expect(detail.handover_candidates.map(item => item.id)).toEqual([f.admin.id]);
    await expect(run(() => care.caseDetail(f.owner, root, opened.id))).rejects.toThrow(/not found/);
    await expect(run(() => care.caseDetail(f.admin, root, opened.id))).rejects.toThrow(/not found/);
    const action = (revision: number, extra: Record<string, unknown>) => ({ command_id: randomUUID(), expected_revision: revision, ...extra });
    await expect(run(() => care.act(f.reporter, root, opened.id, action(1, { action: "add_entry", entry_type: "case_note", note: "Synthetic reporter cannot add protected handling notes." })))).rejects.toThrow(/reporter receipt/);
    await expect(run(() => care.act(f.successor, root, opened.id, action(1, { action: "transition", status: "closed", note: "Synthetic premature closure should remain prohibited." })))).rejects.toThrow(/reporting assessment/);
    await expect(run(() => care.act(f.successor, root, opened.id, action(1, { action: "external_report", authority_type: "child_welfare_committee", reported_at: f.now, reference: "Fictional reference" })))).rejects.toThrow(/adult wellbeing/);
    const handed = await run(() => care.act(f.successor, root, opened.id, action(1, { action: "reassign", owner_user_id: f.admin.id, note: "Synthetic transfer to a separately configured adult wellbeing recipient." })));
    await expect(run(() => care.caseDetail(f.successor, root, opened.id))).rejects.toThrow(/not found/);
    const assessed = await run(() => care.act(f.admin, root, opened.id, action(handed.revision, { action: "reporting_decision", reporting_state: "not_applicable", rationale: "Fictional assessment identified no required external reporting for this concern." })));
    const closed = await run(() => care.act(f.admin, root, opened.id, action(assessed.revision, { action: "transition", status: "closed", note: "Synthetic consultation complete with follow-up discussed and outcome documented." })));
    expect(closed.status).toBe("closed");
    expect((await run(() => care.caseDetail(f.reporter, root, opened.id))).entries).toHaveLength(1);
    const stored = await db.selectFrom("restricted_care_cases").select(["care_kind", "student_id", "learner_person_id"]).where("id", "=", opened.id).executeTakeFirstOrThrow();
    expect(stored).toEqual({ care_kind: "learner_wellbeing", student_id: null, learner_person_id: learner.id });
    expect(await db.selectFrom("students").select("id").where("school_id", "=", root).execute()).toHaveLength(0);
    const outbox = await db.selectFrom("event_outbox").select(["payload", "notification_payload"]).where("aggregate_id", "=", opened.id).execute();
    const core = await sql`SELECT command.safe_context,outcome.metadata FROM campus_model_commands command JOIN campus_model_command_outcomes outcome ON outcome.command_id=command.id WHERE command.school_id=${root}::uuid AND command.source_domain='restricted_care'`.execute(db);
    const serialized = JSON.stringify({ outbox, core: core.rows });
    expect(serialized).not.toContain(learner.id);
    expect(serialized).not.toContain("Fictional engineering learner");
    expect(serialized).not.toContain(input.details);
    const child = await run(() => care.openCase(f.reporter, root, f.intake()));
    expect((await run(() => care.caseDetail(f.owner, root, child.id))).case).toMatchObject({ care_kind: "child_safeguarding", owner_user_id: f.owner.id });
  }, 60_000);
});
