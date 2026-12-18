import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { ProgressiveWorkspaceProvisioner } from "../src/institution-onboarding/progressive-workspace.provisioner.js";
import { linkFixtureStaffIdentity } from "./fixture-human-identity.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { IsolatedAppHttp, type IsolatedHttpSession } from "./isolated-app-http.test-support.js";

const enabled = process.env.ACTIVITY_REVIEW_HTTP_TEST_ISOLATED === "true";
const sourceUrl = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/unused_test";
const pool = new Pool({ connectionString: sourceUrl, max: 3 });
const database = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
const app = new IsolatedAppHttp();
type WorkItem = { id: string; title: string; href: string; action_label: string; status_label: string };
type Manifest = { context: { institution_id: string }; work: { total: number; items: WorkItem[] };
  today: { attention: { total: number }; now: Array<{ href?: string }> } };
type Register = { register: { id: string; state: string; revision: number }; capabilities: { can_finalize: boolean } };

describe.runIf(enabled)("appointed activity reviewer over authenticated HTTP", () => {
  beforeAll(async () => { await app.start(sourceUrl); }, 30_000);
  afterAll(async () => { await app.stop(); await database.destroy(); }, 10_000);

  it("hands submitted work only to its appointed reviewer, then clears it after finalization", async () => {
    // Identity/appointment fixtures are explicit configuration, not signup or
    // ordinary invitation/onboarding acceptance. All operational actions below
    // use normal authenticated HTTP with the real guards and selected Live world.
    const suffix = randomUUID(), password = `QA-${randomUUID()}!River`;
    const passwordHash = await hashPassword(password);
    const account = async (name: string, role: "admin" | "staff") => database.insertInto("users").values({
      username: `review-http-${name}-${suffix}`, email: `review-http-${name}-${suffix}@example.test`, password_hash: passwordHash,
      first_name: name, last_name: "Synthetic", role, email_verified_at: new Date() })
      .returning(["id", "username", "email", "first_name", "last_name", "role", "is_active"]).executeTakeFirstOrThrow();
    const owner = await account("Recorder", "admin"), reviewer = await account("Reviewer", "admin"), unrelated = await account("Unrelated", "admin");
    const connection = database as DatabaseService, core = new CampusModelCoreService(connection);
    const schoolId = await database.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, owner, "UTC"));
    for (const person of [reviewer, unrelated]) {
      await database.insertInto("school_memberships").values({ school_id: schoolId, user_id: person.id, role: "admin", is_active: true }).execute();
      await linkFixtureStaffIdentity(connection, { school_id: schoolId, user_id: person.id, owner_user_id: owner.id });
    }
    const identity = (id: string) => database.transaction().execute(tx => core.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: id, at: new Date().toISOString() }));
    const recorderIdentity = await identity(owner.id), reviewerIdentity = await identity(reviewer.id);
    expect(recorderIdentity.acting && reviewerIdentity.acting).toBe(true);
    const participant = await database.insertInto("school_people").values({ school_id: schoolId, first_name: "Passive", last_name: "Participant" }).returning("id").executeTakeFirstOrThrow();
    const recorderSession = app.session(), reviewerSession = app.session(), unrelatedSession = app.session();
    for (const [session, person] of [[recorderSession, owner], [reviewerSession, reviewer], [unrelatedSession, unrelated]] as const) await session.login(person.email, password, schoolId);
    expect((await app.session().request("/api/v1/workspace/")).status).toBe(401);
    const day = new Date().toISOString().slice(0, 10), activityBase = `/api/v1/schools/${schoolId}/activities`;
    const plan = await recorderSession.json<{ id: string; revision: number }>(`${activityBase}/plans`, "POST", {
      idempotency_key: randomUUID(), title: "HTTP independent review", purpose: "training", timezone: "UTC", starts_on: day,
      recurrence: "once", starts_at: "00:00", ends_at: "23:59", person_ids: [participant.id], attendance_mode: "roll_call",
      recorder_person_id: recorderIdentity.person_id, reviewer_person_id: reviewerIdentity.person_id });
    await recorderSession.json(`${activityBase}/plans/${plan.id}/publish`, "POST", { idempotency_key: randomUUID(), expected_revision: plan.revision });
    const occurrences = await recorderSession.json<{ items: Array<{ id: string; plan_version_id: string }> }>(`${activityBase}/occurrences?from=${day}&until=${day}`);
    const occurrence = occurrences.items.find(item => item.plan_version_id === plan.id)!;
    expect(occurrence).toBeDefined();
    const register = await recorderSession.json<Register>(`${activityBase}/registers/for-occurrence/${occurrence.id}`);
    const registerBase = `${activityBase}/registers/${register.register.id}`, workId = `activity-attendance-review:${register.register.id}`;
    const manifest = (session: IsolatedHttpSession) => session.json<Manifest>("/api/v1/workspace/");
    const hasReview = (value: Manifest) => value.work.items.some(item => item.id === workId);
    for (const session of [recorderSession, reviewerSession, unrelatedSession]) expect(hasReview(await manifest(session))).toBe(false);
    const submit = { expected_revision: register.register.revision, records: [{ person_id: participant.id, status: "present" }] };
    expect((await recorderSession.request(`${registerBase}/submit`, "POST", submit, false)).status).toBe(403);
    await recorderSession.json(`${registerBase}/submit`, "POST", submit);
    const assigned = await manifest(reviewerSession), owned = assigned.work.items.find(item => item.id === workId)!;
    expect(owned).toMatchObject({ title: "Review attendance · HTTP independent review", action_label: "Review register", status_label: "Awaiting review",
      href: `/areas/attendance/registers?date=${day}&register_id=${register.register.id}` });
    expect(assigned.context.institution_id).toBe(schoolId);
    expect(assigned.today.attention.total).toBeGreaterThanOrEqual(1);
    expect(hasReview(await manifest(recorderSession))).toBe(false);
    expect(hasReview(await manifest(unrelatedSession))).toBe(false);
    const selected = await reviewerSession.json<Register>(registerBase);
    expect(selected).toMatchObject({ register: { state: "submitted" }, capabilities: { can_finalize: true } });
    expect((await unrelatedSession.request(`${registerBase}/finalize`, "POST", { expected_revision: selected.register.revision })).status).toBe(403);
    await reviewerSession.json(`${registerBase}/finalize`, "POST", { expected_revision: selected.register.revision });
    expect((await reviewerSession.json<Register>(registerBase)).register.state).toBe("locked");
    for (const session of [recorderSession, reviewerSession, unrelatedSession]) expect(hasReview(await manifest(session))).toBe(false);
    const settled = await manifest(reviewerSession);
    expect(settled.work.total).toBe(0);
    expect(settled.today.attention.total).toBe(0);
  }, 60_000);
});
