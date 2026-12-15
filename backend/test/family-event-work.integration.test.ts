import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { CampusEventsService } from "../src/campus-events/campus-events.service.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { ResponsibilityProjectionService } from "../src/campus-model-core/responsibility-projection.service.js";
import type { AuthenticatedRequest, AuthUser } from "../src/common/request.js";
import { ScopedExecutionClock, SystemWallClock } from "../src/database/execution-clock.runtime.js";
import { ExecutionDataPlaneScope } from "../src/database/execution-data-plane.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { RequestsService } from "../src/requests/requests.service.js";
import { WorkspaceRepository } from "../src/workspace/workspace.repository.js";
import { WorkspaceService } from "../src/workspace/workspace.service.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { financeArrangementServices } from "./finance-arrangements.test-support.js";
import { ownedParticipationTestServices } from "./owned-participation.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
const connectionString = isolated ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/unused";
const database = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString, max: 3 }) }) }) as DatabaseService;
afterAll(() => database.destroy());

const request = (authUser: AuthUser): AuthenticatedRequest => ({
  authUser, requestId: randomUUID(), headers: {}, ip: "127.0.0.1",
}) as AuthenticatedRequest;

describe.runIf(isolated)("exact family event Work", () => {
  it("projects only each eligible child's consent and clears it after receipt, revocation or start", async () => {
    const fixture = await createClassPracticeFixture(database);
    const { schoolId, owner, guardian, learner, secondLearner } = fixture;
    const parent = await database.selectFrom("parents").select("id").where("user_id", "=", guardian.id).executeTakeFirstOrThrow();
    const first = await database.selectFrom("guardian_relationships").select("id").where("guardian_id", "=", parent.id)
      .where("student_id", "=", learner.id).executeTakeFirstOrThrow();
    const second = await database.insertInto("guardian_relationships").values({
      school_id: schoolId, guardian_id: parent.id, student_id: secondLearner.id, relationship: "guardian",
    }).returning("id").executeTakeFirstOrThrow();
    const scope = new ExecutionDataPlaneScope();
    const participation = ownedParticipationTestServices(database, scope);
    const events = new CampusEventsService(database, fixture.events, participation.bridge, participation.authorities,
      participation.core, participation.footprints, participation.planning);
    const requests = new RequestsService(database, undefined, scope, financeArrangementServices(database).reads);
    const workspace = new WorkspaceService(new WorkspaceRepository(database, new ResponsibilityProjectionService(fixture.core)),
      new ScopedExecutionClock(scope, new SystemWallClock()), requests);
    const now = new Date(), start = new Date(now.getTime() + 3_600_000), end = new Date(start.getTime() + 3_600_000);
    const grant = (id: string) => events.grantConsentAuthority(request(owner), id, {
      school_id: schoolId, expected_revision: 0, idempotency_key: randomUUID(), valid_from: now.toISOString().slice(0, 10),
      valid_until: null, provenance: "Reviewed synthetic event consent authority.", verified: true,
    });
    const firstGrant = await grant(first.id) as { revision: number };
    const draft = await events.create(request(owner), {
      school_id: schoolId, idempotency_key: randomUUID(), event_type: "workshop", subject_id: null,
      title: "Sibling workshop", description: "An isolated consent workflow.", venue: "Training studio",
      starts_at: start.toISOString(), ends_at: end.toISOString(),
      audience: { mode: "students", class_section_ids: [], student_ids: [learner.id, secondLearner.id] },
      participation_requirement: "mandatory", requires_rsvp: false, requires_guardian_consent: true,
      payment_required: false, payment_amount_paise: null, payment_due_on: null, payment_currency: "INR",
      sessions: [{
        title: "Workshop session", session_type: "activity", venue: "Training studio",
        starts_at: start.toISOString(), ends_at: end.toISOString(), attendance_mode: "none", participant_student_ids: [],
      }], checklist: [], staff: [],
    });
    await events.publish(request(owner), draft.id, {
      school_id: schoolId, expected_revision: draft.revision, idempotency_key: randomUUID(),
    });
    const projected = async (actor: AuthUser, at = now) => {
      const environment = createLiveExecutionEnvironment({
        institution_id: schoolId, clock: { now: () => at, nowIso: () => at.toISOString() },
      });
      const result = await executionEnvironmentStorage.run(environment, () => workspace.manifest(actor, environment, {
        mode: "live", institution_id: schoolId, namespace_id: `live:${schoolId}`,
      }));
      return result.work.items.filter(item => item.href.includes(draft.id));
    };
    expect(await projected(learner.actor)).toEqual([]);
    expect(await projected(guardian)).toEqual([expect.objectContaining({
      subject_label: "Sana", href: expect.stringContaining(`student_id=${learner.id}`),
    })]);
    expect((await events.detail(guardian, draft.id, schoolId, secondLearner.id)).permissions.can_consent).toBe(false);
    await grant(second.id);
    expect(await projected(guardian)).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject_label: "Asha", href: expect.stringContaining(`student_id=${secondLearner.id}`) }),
      expect.objectContaining({ subject_label: "Sana", href: expect.stringContaining(`student_id=${learner.id}`) }),
    ]));

    const exact = await events.detail(guardian, draft.id, schoolId, secondLearner.id);
    const saved = await events.consent(request(guardian), draft.id, {
      school_id: schoolId, student_id: secondLearner.id, expected_revision: exact.viewer_participants[0]!.consent_revision,
      status: "granted", note: "", idempotency_key: randomUUID(),
    });
    expect(saved.viewer_participants[0]).toMatchObject({ student_id: secondLearner.id, consent_status: "granted" });
    expect(await projected(guardian)).toEqual([expect.objectContaining({ subject_label: "Sana" })]);
    expect(await projected(guardian, new Date(start.getTime() + 1))).toEqual([]);
    await events.revokeConsentAuthority(request(owner), first.id, {
      school_id: schoolId, expected_revision: firstGrant.revision, idempotency_key: randomUUID(),
      reason: "Review withdrew this exact consent authority.",
    });
    expect(await projected(guardian)).toEqual([]);
  });
});
