import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { FastifyReply } from "fastify";
import { sql, type Transaction } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, admitAssistantPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy,
} from "../src/agent/assistant-execution-policy.js";
import { stableHash } from "../src/agent/gateway.js";
import { UI_CAPABILITY_PROTOCOL_HEADER, uiCapabilityScope, uiCapabilitySourceOf, type UiCapabilitySnapshot } from "../src/agent/workspace-ui-capability-context.js";
import { WorkspaceUiJournal, type WorkspaceDiaryAcknowledgementReview } from "../src/agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER, type WorkspaceUiCommand } from "../src/agent/workspace-ui-tools.js";
import type { AuthenticatedRequest } from "../src/common/request.js";
import { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { SchoolController } from "../src/school/school.controller.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)("reviewed Interactive acknowledgement at the owning Diary controller", () => {
  let db: DatabaseService;
  beforeAll(() => { db = new DatabaseService(); });
  afterAll(async () => { await db?.destroy(); });

  async function preparedReview(variant: "self" | "dependent" = "self") {
    const fixture = await createClassPracticeFixture(db);
    const actor = variant === "self" ? fixture.learner.actor : fixture.guardian;
    const { school, schoolId } = fixture, studentId = fixture.learner.id;
    const item = await db.insertInto("diary_items").values({ school_id: schoolId, class_section_id: fixture.classId, term_id: fixture.termId,
      date: fixture.date, item_type: "announcement", subject_id: null, title: "Synthetic acknowledgement", body: "Synthetic published announcement.",
      author_id: fixture.teacher.id, due_at: null, published_at: new Date(Date.now() - 1_000),
      requires_acknowledgement: true }).returningAll().executeTakeFirstOrThrow();
    const detail = await school.exactDiaryItem(actor, item.id, studentId);
    expect(detail).toMatchObject({ acknowledged: false, requires_acknowledgement: true, acknowledgement_source_revision: expect.stringMatching(/^[a-f0-9]{64}$/) });
    const sourceRevision = detail.acknowledgement_source_revision!;
    const sessionHash = randomUUID(), clientBinding = randomUUID(), threadId = randomUUID(), rootId = randomUUID();
    const now = new Date();
    await db.updateTable("users").set({ pro_features_enabled: true }).where("id", "=", actor.id).execute();
    await db.insertInto("auth_sessions").values({ token_hash: sessionHash, user_id: actor.id, csrf_token: randomUUID(),
      active_school_id: schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
    const portal = variant === "self" ? "student" : "parent";
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,student_id,portal)
      VALUES(${threadId}::uuid,${actor.id}::uuid,${schoolId}::uuid,${studentId}::uuid,${portal})`.execute(db);
    const scope = { threadId, actorId: actor.id, institutionId: schoolId, childId: studentId, sessionHash,
      namespaceId: `live:${schoolId}`, origin: "https://fixture.example.test" };
    const client = { presentation: "compact", client_id: randomUUID(), view_session: randomUUID(), generation: 1 };
    const mode = await changeAssistantPolicy(db, scope, { ...client, mode: "interactive", expected_revision: 0, request_id: randomUUID() });
    const policy = { version: mode.version, context_id: mode.context_id, revision: mode.revision, client_id: mode.client_id,
      view_session: mode.view_session!, generation: mode.generation, grant_id: mode.grant!.id };
    const uiPolicy = { contextId: mode.context_id, revision: mode.revision, grant: mode.grant!.id };
    const journal = new WorkspaceUiJournal(db);
    const reference = { rootId, binding: stableHash([sessionHash, clientBinding]) };
    const admit = (tx: Transaction<Database>, id: string, effect = false) => assertAssistantRunPolicy(tx, id,
      effect ? "workspace_effect" : "workspace_control", { lock: true, scope, reference: policy });
    const record = async (tx: Transaction<Database>, id: string) => {
      const admission = await admitAssistantPolicy(tx, scope, policy);
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Synthetic acknowledgement review','running','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx, id, admission);
    };
    await db.transaction().execute(async tx => {
      await record(tx, rootId);
      await journal.start(tx, rootId, reference.binding, sessionHash, { policy: uiPolicy, reviewRequests: "2" });
    });

    const feature = "messages.diary.abcdefgh12345678";
    const definition = { id: "diary-relationship", revision: 1, variant };
    const target = { definition, calendarDay: false, ownerChange: false };
    const owner = { definition, instance: randomUUID(), scope: uiCapabilityScope(uiPolicy), registrationEpoch: 1 };
    const snapshot = (): UiCapabilitySnapshot => ({ id: randomUUID(), revision: randomUUID(), owner,
      observedAt: new Date().toISOString(), readiness: "ready", values: {} });
    const inspect = { id: randomUUID(), kind: "inspect", feature } satisfies WorkspaceUiCommand;
    expect(await journal.issue(reference, rootId, inspect, [], tx => admit(tx, rootId), target)).toBe(true);
    const before = uiCapabilitySourceOf(snapshot());
    await journal.claim(reference, rootId, inspect.id, tx => admit(tx, rootId), before);
    const packet = (await journal.entry(reference, rootId, inspect.id)).packet!;
    const after = snapshot();
    const observation = { feature, href: `/areas/messages/diary?scope=${variant}&student_id=${studentId}&diary_item=${item.id}`,
      title: "Diary detail", controls: [], revision: after.revision };
    const next = await journal.accept(reference, rootId, { id: inspect.id, status: "applied", observation }, true,
      async (tx, id) => { await record(tx,id); return true; }, async tx => !!await admit(tx, rootId), {
        requireClaim: true, capability: { root_id: rootId, workspace: observation, receipt: { version: "2", threadId, runId: rootId,
          step: packet.step, callId: inspect.id, action: packet.action, inputHash: packet.inputHash, policy: uiPolicy, source: before,
          after, status: "verified", execution: "finished", verification: "passed" } },
      });
    expect(next.next).toBeDefined();
    const runId = next.next!;
    const basis = { id: item.id, date: fixture.date, title: item.title, item_type: item.item_type, acknowledged: false,
      requires_acknowledgement: true, acknowledgement_source_revision: sourceRevision };
    const basisHash = stableHash(basis);
    const basisStepId = (await sql<{ id: string }>`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
      VALUES(${runId}::uuid,'workspace_family_diary','read',${JSON.stringify({ diary_item: item.id })}::jsonb,${JSON.stringify(basis)}::jsonb,${basisHash})
      RETURNING id`.execute(db)).rows[0]!.id;
    const review: WorkspaceDiaryAcknowledgementReview = { scope: { thread_id: threadId, school_id: schoolId, actor_user_id: actor.id, student_id: studentId },
      input: { request_id: randomUUID(), item_id: item.id }, basisStepId, basisHash, variant, expected: { acknowledgement_source_revision: sourceRevision } };
    const act = { id: randomUUID(), kind: "act", feature, controlId: "review-acknowledge-diary", observationRevision: after.revision } satisfies WorkspaceUiCommand;
    expect(await journal.issue(reference, runId, act, [], tx => admit(tx, runId, true), target, undefined, review)).toBe(true);
    const source = uiCapabilitySourceOf(after);
    await journal.claim(reference, runId, act.id, tx => admit(tx, runId, true), source);
    const reviewPacket = (await journal.entry(reference, runId, act.id)).packet!;
    const stage = () => journal.accept(reference, runId, { id: act.id, status: "blocked" }, false, () => Promise.resolve(false),
      async tx => !!await admit(tx, runId, true), { requireClaim: true, capability: { root_id: rootId, receipt: { version: "2", threadId, runId,
        step: reviewPacket.step, callId: act.id, action: reviewPacket.action, inputHash: reviewPacket.inputHash, policy: uiPolicy, source,
        status: "awaiting_input", execution: "not_started", verification: "inconclusive" } } });

    const body = { request_id: review.input.request_id, student_id: studentId,
      workspace_review: { thread_id: threadId, run_id: runId, root_id: rootId, call_id: act.id } };
    const request = { authUser: actor, sessionHash, host: "fixture.example.test", protocol: "https", headers: {
      [WORKSPACE_UI_BINDING_HEADER]: clientBinding, [UI_CAPABILITY_PROTOCOL_HEADER]: "2",
      [ASSISTANT_EXECUTION_POLICY_HEADER]: JSON.stringify(policy),
    } } as unknown as AuthenticatedRequest;
    const controller = new SchoolController(school, fixture.events);
    async function confirm(nextBody: unknown = body, req = request, itemId = item.id) {
      const status = vi.fn();
      const data = await controller.acknowledge({ ...req, body: nextBody }, { status } as unknown as FastifyReply, itemId);
      return { data, http: status.mock.calls[0]?.[0] };
    }
    const count = () => db.selectFrom("diary_acknowledgements").select("id").where("item_id", "=", item.id).execute();
    const state = async () => (await sql<{ status: string; receipt: unknown }>`SELECT status,receipt FROM agent_actions
      WHERE id=${review.input.request_id}::uuid`.execute(db)).rows[0];
    const readOnly = () => changeAssistantPolicy(db, scope, { ...client, mode: "read_only", expected_revision: mode.revision,
      generation: 2, request_id: randomUUID() }, tx => journal.revokeThread(tx, threadId));
    return { ...fixture, actor, item, studentId, threadId, runId, reference, journal, request, body, confirm, stage, state, count, readOnly };
  }

  it.each(["self", "dependent"] as const)("confirms one exact %s acknowledgement, retains its receipt and refuses other scope", async variant => {
    const f = await preparedReview(variant);
    await expect(f.confirm()).rejects.toThrow("has not reached confirmation");
    await expect(f.stage()).resolves.toEqual({ created: false, reviewStaged: true });
    await expect(f.confirm({ request_id: f.body.request_id, student_id: f.studentId })).rejects.toThrow();
    await expect(f.confirm({ ...f.body, student_id: f.secondLearner.id })).rejects.toThrow("different Assistant session or learner");
    await expect(f.confirm(f.body, { ...f.request, host: "other.fixture.example.test" })).rejects.toThrow("different Assistant session");
    await expect(f.confirm(f.body, { ...f.request, headers: { ...f.request.headers, [WORKSPACE_UI_BINDING_HEADER]: randomUUID() } }))
      .rejects.toThrow("session could not be found");
    await expect(f.confirm(f.body, f.request, randomUUID())).rejects.toThrow("exact Diary review");
    await expect(f.confirm(f.body, { ...f.request, hostedCampusSimulator: true })).rejects.toThrow("original Live Interactive review");
    expect(await f.count()).toHaveLength(0);

    const [first, retry] = await Promise.all([f.confirm(), f.confirm()]);
    expect(first.data).toEqual(retry.data);
    expect([first.http, retry.http].sort()).toEqual([200, 201]);
    expect(await f.state()).toMatchObject({ status: "succeeded", receipt: { result: { acknowledgement_id: first.data.id } } });
    expect(await f.count()).toEqual([{ id: first.data.id }]);
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ acknowledged: true });
    const events = await db.selectFrom("event_outbox").select("id").where("aggregate_type", "=", "diary_acknowledgement")
      .where("aggregate_id", "=", first.data.id).execute();
    expect(events).toHaveLength(1);
    await f.readOnly();
    await expect(f.confirm()).resolves.toEqual({ data: first.data, http: 200 });
    expect(await f.count()).toHaveLength(1);
  });

  it("refuses a source edited after the exact review and rolls back the dispatch claim", async () => {
    const f = await preparedReview();
    await f.stage();
    await db.updateTable("diary_items").set({ body: "A different synthetic source." }).where("id", "=", f.item.id).execute();
    await expect(f.confirm()).rejects.toThrow("changed after review");
    expect(await f.count()).toHaveLength(0);
    expect(await f.state()).toEqual({ status: "pending", receipt: null });
  });

  it("distinguishes an already applied manual acknowledgement from the pending review", async () => {
    const f = await preparedReview();
    await f.stage();
    const manual = await f.confirm({ student_id: f.studentId });
    expect(manual.http).toBe(201);
    await expect(f.confirm()).rejects.toThrow("already acknowledged");
    expect(await f.count()).toEqual([{ id: manual.data.id }]);
    expect(await f.state()).toEqual({ status: "pending", receipt: null });
    await expect(f.journal.stop(f.reference)).resolves.toMatchObject({ review: "prevented" });
    await expect(f.confirm()).rejects.toThrow("expired or was dismissed");
  });

  it("rechecks the guardian relationship inside the owning transaction", async () => {
    const f = await preparedReview("dependent");
    await f.stage();
    await db.deleteFrom("guardian_relationships").where("student_id", "=", f.studentId).execute();
    await expect(f.confirm()).rejects.toThrow("current linked guardian");
    expect(await f.count()).toHaveLength(0);
    expect(await f.state()).toEqual({ status: "pending", receipt: null });
  });

  it("rechecks expiry after waiting for the native acknowledgement lock", async () => {
    const f = await preparedReview();
    await f.stage();
    let announceLock!: (pid: number) => void, releaseLock!: () => void;
    const locked = new Promise<number>(resolve => { announceLock = resolve; });
    const release = new Promise<void>(resolve => { releaseLock = resolve; });
    const key = `diary-acknowledgement:live:${f.schoolId}:${f.item.id}:${f.studentId}`;
    const holder = db.transaction().execute(async tx => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`.execute(tx);
      announceLock((await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(tx)).rows[0]!.pid);
      await release;
    });
    const pid = await locked;
    const attempt = f.confirm().then(result => ({ result }), error => ({ error }));
    try {
      await vi.waitFor(async () => {
        expect((await sql`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
          AND ${pid}::int=ANY(pg_blocking_pids(pid))`.execute(db)).rows[0]).toBeDefined();
      });
      await db.updateTable("agent_execution_policies").set({ grant_expires_at: sql<Date>`clock_timestamp()-interval '1 second'` })
        .where("thread_id", "=", f.threadId).execute();
    } finally {
      releaseLock();
      await holder;
    }
    expect(await attempt).toMatchObject({ error: expect.objectContaining({ message: expect.stringContaining("visible session has changed") }) });
    expect(await f.count()).toHaveLength(0);
    expect(await f.state()).toEqual({ status: "pending", receipt: null });
  });

  it("refuses pending Assistant confirmation after Read-only and retains the ordinary user gesture", async () => {
    const f = await preparedReview();
    await f.stage();
    await f.readOnly();
    await expect(f.confirm()).rejects.toThrow();
    expect(await f.count()).toHaveLength(0);
    const native = await f.confirm({ student_id: f.studentId });
    expect(native.http).toBe(201);
    expect(await f.count()).toEqual([{ id: native.data.id }]);
    expect((await f.state())?.status).not.toBe("succeeded");
  });
});
