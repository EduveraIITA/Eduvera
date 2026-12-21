import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { FeeAuthoritySourceService } from "../src/governance/fee-authority-source.service.js";
import { FeeLedgerService } from "../src/operations/fee-ledger.service.js";
import { createLearningOfferingFixture } from "./learning-offerings.test-support.js";
import { financeArrangementServices } from "./finance-arrangements.test-support.js";
import { createVisitGuestFixture } from "./visit-guest-view.test-support.js";
import { RequestsService } from "../src/requests/requests.service.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/college_governance_unused_test";
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 3 }) }) }) as DatabaseService;
beforeAll(() => { process.env.INVITATION_EMAIL_ENABLED = "false"; });
afterAll(() => db.destroy());

describe.skipIf(!enabled)("College governance and adult fee access", () => {
  it("records then independently verifies the original delegation before holder adoption and private self-payer access", async () => {
    const f = await createLearningOfferingFixture(db), finance = financeArrangementServices(db);
    const source = new FeeAuthoritySourceService(db, finance.core, finance.core, finance.core);
    const independent = f.instructor.actor;
    // Fixture-only authorization: preserve the invited person's exact endpoint.
    await db.insertInto("school_memberships").values({ school_id: f.schoolId, user_id: independent.id, role: "admin" }).execute();
    const fOwner = await db.transaction().execute(tx => finance.core.resolveAccountEndpoint(tx, { school_id: f.schoolId, user_id: f.owner.id, at: new Date().toISOString() }));
    if (!fOwner.acting) throw new Error("The fixture owner needs a current endpoint.");
    const profile = await db.selectFrom("institution_regulatory_profiles").selectAll().where("school_id", "=", f.schoolId).executeTakeFirstOrThrow();
    await finance.governance.updateProfile(f.owner, f.schoolId, { ...profile, institution_kind: "college", country_code: "IN", capability_packs: ["india_college_core"], education_levels: ["undergraduate"], expected_revision: profile.revision });
    const view = await source.workspace(f.owner, f.schoolId);
    expect(view).toMatchObject({ state: "not_configured", can_prepare: true, can_review: false });
    const input = { command_id: randomUUID(), expected: null, holder_user_id: f.owner.id, holder_person_id: fOwner.person_id, confirmed: true,
      document: { issuer: "Fictional Institute Board", title: "Payment-plan delegation", reference: "FICT-GOV-2026-13", provision: "Finance holder may decide fee payment arrangements up to INR 30000.", effective_from: view.today, effective_until: null, max_amount_inr: 30000 } };
    await expect(source.draft(f.learner.actor, f.schoolId, input)).rejects.toThrow(/administrator/);
    await expect(source.draft(f.owner, f.schoolId, { ...input, holder_person_id: f.learner.id })).rejects.toThrow(/current Finance holder/);
    const recorded = await source.draft(f.owner, f.schoolId, input);
    expect(recorded.state).toBe("draft");
    expect(await source.draft(f.owner, f.schoolId, input)).toEqual({ ...recorded, replayed: true });
    expect((await source.workspace(f.owner, f.schoolId, input.command_id)).confirmation).toMatchObject({ state: "accepted", result: { mandate_id: recorded.mandate_id } });
    expect((await finance.authority.workspace(f.owner, f.schoolId)).candidates).toEqual([]);
    const draft = (await source.workspace(independent, f.schoolId)).draft as { expected: { source: { revision: number } } };
    expect(draft.expected).toBeTruthy();
    const review = { command_id: randomUUID(), expected: draft.expected, review_note: "Compared original fictional board decision and its amount limit.", confirmed: true };
    await expect(source.review(f.owner, f.schoolId, review)).rejects.toThrow(/separate administrator/);
    await expect(source.review(independent, f.schoolId, { ...review, expected: { ...draft.expected, source: { ...draft.expected.source, revision: 999 } } })).rejects.toThrow(/changed/);
    const verified = await source.review(independent, f.schoolId, review);
    expect(verified).toMatchObject({ state: "verified", mandate_id: recorded.mandate_id, revision: recorded.revision + 1 });
    expect(await source.review(independent, f.schoolId, review)).toEqual({ ...verified, replayed: true });
    const candidate = (await finance.authority.workspace(f.owner, f.schoolId)).candidates[0]!;
    expect(candidate).toMatchObject({ mandate_id: recorded.mandate_id, max_amount_paise: 3000000 });
    expect((await finance.authority.workspace(f.owner, f.schoolId)).route.state).not.toBe("ready");
    const confirm = { command_id: randomUUID(), mandate_id: candidate.mandate_id, expected: candidate.expected, attestation: true };
    await expect(finance.authority.confirm(independent, f.schoolId, confirm)).rejects.toThrow(/Only the current holder/);
    await finance.authority.confirm(f.owner, f.schoolId, confirm);
    expect((await finance.authority.workspace(f.owner, f.schoolId)).route.state).toBe("ready");
    const ledger = new FeeLedgerService(db, finance.core, finance.core, finance.core, finance.core);
    const issue = { command_id: randomUUID(), invoice_id: randomUUID(), beneficiary: { person_id: f.learner.id, expected_revision: f.learner.person.revision }, reference: `MIET-${randomUUID()}`, description: "Fictional adult tuition", amount_paise: 150000, due_on: view.today };
    await ledger.issue(f.owner, f.schoolId, issue);
    const own = () => finance.reads.workspace(f.learner.actor, f.schoolId, undefined, issue.invoice_id, undefined, f.learner.id);
    await expect(own()).rejects.toThrow(/explicit access/);
    const account = await finance.reads.workspace(f.owner, f.schoolId, undefined, issue.invoice_id, undefined, f.learner.id);
    const until = new Date(Date.parse(`${view.today}T12:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10);
    const entitlement = { command_id: randomUUID(), entitlement_id: randomUUID(), expected_revision: account.invoices[0]!.stream_revision, valid_from: view.today, valid_until: until, attested_adult_self_payer: true };
    await expect(finance.arrangements.enableSelfPayer(independent, f.schoolId, issue.invoice_id, entitlement)).rejects.toThrow();
    await finance.arrangements.enableSelfPayer(f.owner, f.schoolId, issue.invoice_id, entitlement);
    expect((await own()).invoices[0]).toMatchObject({ person_id: f.learner.id, can_request: true });
    await expect(finance.reads.workspace(f.secondLearner.actor, f.schoolId, undefined, issue.invoice_id, undefined, f.learner.id)).rejects.toThrow();
  }, 60_000);

  it("seeds college-specific sourced suggestions, requires independent publication and acknowledges only exact member audiences", async () => {
    const f = await createLearningOfferingFixture(db), { governance } = financeArrangementServices(db), independent = f.instructor.actor;
    await db.insertInto("school_memberships").values({ school_id: f.schoolId, user_id: independent.id, role: "admin" }).execute();
    const before = await governance.workspace(f.owner, f.schoolId);
    const body = { title: "College anti-ragging and campus conduct", summary: "Fictional policy for this college test.", body_markdown: "Learners use the confidential campus reporting route for unsafe behaviour. The designated team handles escalation.", audience_roles: ["member"], requires_acknowledgement: true, effective_on: null, review_due_on: null, source_note: "Reviewed against the UGC source and fictional institute procedure." };
    await expect(governance.saveDraft(f.owner, f.schoolId, "college_anti_ragging", body)).rejects.toThrow(/unavailable/);
    await governance.updateProfile(f.owner, f.schoolId, { ...before.profile, country_code: "IN", institution_kind: "college", education_levels: ["undergraduate"], capability_packs: ["india_college_core"], expected_revision: before.profile.revision });
    const college = await governance.workspace(f.owner, f.schoolId);
    expect(college.metrics.applicable).toBe(13);
    expect(college.families).toContainEqual(expect.objectContaining({ code: "college_grievances", applicable: true, source_references: expect.arrayContaining([expect.objectContaining({ url: expect.stringContaining("ugc.gov.in") })]) }));
    expect(college.families).toContainEqual(expect.objectContaining({ code: "child_protection", applicable: false }));
    const draft = await governance.saveDraft(f.owner, f.schoolId, "college_anti_ragging", body);
    const submitted = await governance.submitForReview(f.owner, f.schoolId, draft.id, { expected_revision: draft.revision });
    const publish = { decision: "publish", expected_revision: submitted.revision, note: "Fictional independent policy review.", override_reason: "" };
    await expect(governance.review(f.owner, f.schoolId, draft.id, { ...publish, override_reason: "An administrator tried to bypass independent review." })).rejects.toThrow(/different active administrator/);
    await governance.review(independent, f.schoolId, draft.id, publish);
    expect((await governance.publishedPolicies(f.learner.actor, f.schoolId)).policies).toContainEqual(expect.objectContaining({ id: draft.id, acknowledgement_id: null }));
    const requests = new RequestsService(db);
    const work = () => requests.workspaceItems(f.learner.actor, { school_id: f.schoolId, school_name: "Fictional College", timezone: "UTC", environment_namespace_id: `live:${f.schoolId}`, recorded_at: new Date().toISOString(), membership_roles: ["member"], relationships: [], assignments: [] });
    expect(await work()).toContainEqual(expect.objectContaining({ kind: "policy_acknowledgement", source_id: draft.id }));
    const visible = async (userId: string) => (await sql<{ allowed: boolean }>`SELECT event_user_is_authorized(${f.schoolId}::uuid,'governance.policy.published',jsonb_build_object('version_id',${draft.id}::text),${userId}::uuid) AS allowed`.execute(db)).rows[0]!.allowed;
    expect(await visible(f.learner.actor.id)).toBe(true);
    // The policy register has its own administrator refresh audience. A refresh
    // must never assign an acknowledgement or notification outside the version audience.
    expect(await visible(f.owner.id)).toBe(true);
    const publication = await db.selectFrom("event_outbox")
      .select(["audience_user_ids", "notification_user_ids"])
      .where("school_id", "=", f.schoolId).where("aggregate_id", "=", draft.id)
      .where("event_type", "=", "governance.policy.published").executeTakeFirstOrThrow();
    expect(publication.audience_user_ids).toEqual(expect.arrayContaining([f.owner.id, f.learner.actor.id]));
    expect(publication.notification_user_ids).toContain(f.learner.actor.id);
    expect(publication.notification_user_ids).not.toContain(f.owner.id);
    await expect(governance.acknowledge(f.owner, f.schoolId, draft.id, { acknowledgement_text: "I acknowledge this version." })).rejects.toThrow(/membership audience/);
    const ack = await governance.acknowledge(f.learner.actor, f.schoolId, draft.id, { acknowledgement_text: "I acknowledge this version." });
    expect(ack.membership_role).toBe("member");
    expect(await work()).not.toContainEqual(expect.objectContaining({ source_id: draft.id }));
    expect((await governance.publishedPolicies(f.learner.actor, f.schoolId)).policies).toContainEqual(expect.objectContaining({ id: draft.id, acknowledgement_id: ack.id }));
  }, 60_000);
  it("excludes a genuine assigned-work visitor from institution member policy access and live publication", async () => {
    const f = await createVisitGuestFixture(db, { pending: true }), { governance } = financeArrangementServices(db);
    const sharing = await f.run(async () => f.sharing.share(f.user, f.schoolId, f.visit.id, await f.shareInput(0)));
    const limited = (await f.join({ kind: "visit_arrangement", source_id: f.visit.id, access_id: sharing.current!.id })).user;
    expect(await db.selectFrom("school_memberships").select(["role", "access_scope"]).where("school_id", "=", f.schoolId).where("user_id", "=", limited.id).execute()).toEqual([{ role: "member", access_scope: "assigned_work" }]);
    const profile = (await governance.workspace(f.user, f.schoolId)).profile;
    await governance.updateProfile(f.user, f.schoolId, { ...profile, country_code: "IN", institution_kind: "college", education_levels: ["undergraduate"], capability_packs: ["india_college_core"], expected_revision: profile.revision });
    const draft = await governance.saveDraft(f.user, f.schoolId, "college_communications", { title: "Fictional college communications", summary: "Test college policy.", body_markdown: "Use official institution channels as described in the policy.", audience_roles: ["member"], requires_acknowledgement: true, effective_on: null, review_due_on: null, source_note: "Fictional compliance review." });
    const submitted = await governance.submitForReview(f.user, f.schoolId, draft.id, { expected_revision: draft.revision });
    await governance.review(f.user, f.schoolId, draft.id, { decision: "publish", expected_revision: submitted.revision, note: "Reviewed fictional communication channels.", override_reason: "Only one administrator exists in this isolated test institution." });
    expect((await governance.publishedPolicies(limited, f.schoolId)).policies).toEqual([]);
    await expect(governance.acknowledge(limited, f.schoolId, draft.id, { acknowledgement_text: "I acknowledge this version." })).rejects.toThrow(/membership audience/);
    expect((await sql<{ allowed: boolean }>`SELECT event_user_is_authorized(${f.schoolId}::uuid,'governance.policy.published',jsonb_build_object('version_id',${draft.id}::text),${limited.id}::uuid) AS allowed`.execute(db)).rows[0]!.allowed).toBe(false);
  }, 60_000);

});
