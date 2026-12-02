import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql, type Transaction } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assignmentWorkProjection } from "../src/agent/assignment-work.js";
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, admitAssistantPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy,
} from "../src/agent/assistant-execution-policy.js";
import { stableHash } from "../src/agent/gateway.js";
import {
  UI_ASSIGNMENT_WORK_HEADER, UI_CAPABILITY_PROTOCOL_HEADER, uiCapabilityScope, uiCapabilitySourceOf, type UiCapabilitySnapshot,
} from "../src/agent/workspace-ui-capability-context.js";
import { WorkspaceUiJournal, type WorkspaceAssignmentAction } from "../src/agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER, type WorkspaceUiCommand } from "../src/agent/workspace-ui-tools.js";
import type { AuthenticatedRequest } from "../src/common/request.js";
import { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import type { AssignmentAssistantWork } from "../src/learning/learning-assignment.contracts.js";
import { LearningAssignmentsController } from "../src/learning/learning-assignments.controller.js";
import { createLearningAssignmentFixture } from "./learning-assignments.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)("Exact Assistant assignment work through the native owner", () => {
  let db: DatabaseService;
  let uploads: string;
  beforeAll(async () => {
    uploads = await mkdtemp(join(tmpdir(), "thatcampus-assignment-assistant-test-"));
    process.env.UPLOAD_DIR = uploads;
    db = new DatabaseService();
  });
  afterAll(async () => {
    await db?.destroy();
    if (uploads) await rm(uploads, { recursive: true, force: true });
  });

  async function fixture() {
    const f = await createLearningAssignmentFixture(db);
    const assignment = await f.publish();
    const id = assignment.assignment_id, learnerId = f.learner.id, user = f.learner.actor;
    const detail = async () => {
      const work = await f.assignments.detail(user, id, learnerId);
      if (work.context !== "learner" || !work.draft || !work.draft_manifest_hash) throw new Error("Expected the current learner draft proof");
      return { ...work, draft: work.draft, manifestHash: work.draft_manifest_hash };
    };
    const basis = async () => {
      const work = await detail();
      return { expected_revision: work.draft.revision, expected_assignment_revision: work.item.revision, expected_manifest_hash: work.manifestHash };
    };
    const save = (body: unknown) => f.assignments.saveWork(user, id, learnerId, body);
    const submit = (body: unknown) => f.assignments.submit(user, id, learnerId, body);
    const attempts = () => db.selectFrom("learning_assignment_attempts").select(["id", "body", "manifest_hash"])
      .where("school_id", "=", f.schoolId).where("assignment_id", "=", id).where("learner_id", "=", learnerId).execute();
    return { ...f, id, learnerId, user, detail, basis, save, submit, attempts };
  }

  async function preparedWorkspace(f: Awaited<ReturnType<typeof fixture>>, work: AssignmentAssistantWork) {
    const { user, schoolId, learnerId, id } = f;
    const journal = new WorkspaceUiJournal(db), controller = new LearningAssignmentsController(f.assignments);
    const now = new Date(), sessionHash = randomUUID(), binding = randomUUID(), threadId = randomUUID(), rootId = randomUUID();
    await db.updateTable("users").set({ pro_features_enabled: true }).where("id", "=", user.id).execute();
    await db.insertInto("auth_sessions").values({ token_hash: sessionHash, user_id: user.id, csrf_token: randomUUID(),
      active_school_id: schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,student_id,portal)
      VALUES(${threadId}::uuid,${user.id}::uuid,${schoolId}::uuid,${learnerId}::uuid,'student')`.execute(db);
    const scope = { threadId, actorId: user.id, institutionId: schoolId, childId: learnerId, sessionHash,
      namespaceId: `live:${schoolId}`, origin: "https://fixture.example.test" };
    const client = { presentation: "compact", client_id: randomUUID(), view_session: randomUUID(), generation: 1 };
    const mode = await changeAssistantPolicy(db, scope, { ...client, mode: "interactive", expected_revision: 0, request_id: randomUUID() });
    const policy = { version: mode.version, context_id: mode.context_id, revision: mode.revision, client_id: mode.client_id,
      view_session: mode.view_session!, generation: mode.generation, grant_id: mode.grant!.id };
    const original = { contextId: mode.context_id, revision: mode.revision, grant: mode.grant!.id };
    const reference = { rootId, binding: stableHash([sessionHash, binding]) };
    const admit = (tx: Transaction<Database>, runId: string, effect = false) => assertAssistantRunPolicy(tx, runId,
      effect ? "workspace_effect" : "workspace_control", { lock: true, scope, reference: policy });
    const record = async (tx: Transaction<Database>, runId: string) => {
      const admission = await admitAssistantPolicy(tx, scope, policy);
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${runId}::uuid,${threadId}::uuid,${runId}::uuid,'Synthetic assignment work','running','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx, runId, admission);
    };
    await db.transaction().execute(async tx => {
      await record(tx, rootId);
      await journal.start(tx, rootId, reference.binding, sessionHash, { policy: original, reviewRequests: "5" });
    });

    const feature = "messages.assignments.0123456789abcdef";
    const href = `/areas/messages/assignments?scope=self&student_id=${learnerId}&assignment=${id}`;
    const definition = { id: "assignments-browse", revision: 1, variant: "self" };
    const owner = { definition, instance: randomUUID(), scope: uiCapabilityScope(original), registrationEpoch: 1 };
    const destination = { definition, calendarDay: false, ownerChange: false };
    const snapshot = (values: UiCapabilitySnapshot["values"] = {}): UiCapabilitySnapshot => ({ id: randomUUID(), revision: randomUUID(), owner,
      observedAt: new Date().toISOString(), readiness: "ready", values });
    async function advance(runId: string, command: WorkspaceUiCommand, current: UiCapabilitySnapshot, compareControl?: string) {
      expect(await journal.issue(reference, runId, command, [], tx => admit(tx, runId), { ...destination, ...(compareControl ? { compareControl } : {}) })).toBe(true);
      const source = uiCapabilitySourceOf(current);
      await journal.claim(reference, runId, command.id, tx => admit(tx, runId), source);
      const packet = (await journal.entry(reference, runId, command.id)).packet!;
      const after = snapshot(compareControl ? { [compareControl]: { kind: "matches_requested_value", matches: true } } : {});
      const observation = { feature, href, title: "Learner work", revision: after.revision, controls: [] };
      const next = await journal.accept(reference, runId, { id: command.id, status: "applied", observation }, true,
        async (tx, nextRun) => { await record(tx, nextRun); return true; }, async tx => !!await admit(tx, runId), {
          requireClaim: true, capability: { root_id: rootId, workspace: observation, receipt: { version: "2", threadId, runId,
            step: packet.step, callId: command.id, action: packet.action, inputHash: packet.inputHash, policy: original,
            source, after, status: "verified", execution: "finished", verification: "passed" } },
        });
      expect(next.next).toBeTruthy();
      return { runId: next.next!, after };
    }
    const first = await advance(rootId, { id: randomUUID(), kind: "inspect", feature }, snapshot());
    const { runId, after } = work.kind === "save_draft" ? await advance(first.runId, { id: randomUUID(), kind: "act", feature,
      controlId: "assignment-response", observationRevision: first.after.revision, value: work.body.body }, first.after, "assignment-response") : first;
    const args = { context: "self" as const, context_id: learnerId, page: 1, id };
    const { basis } = assignmentWorkProjection(await f.detail(), args, schoolId, learnerId);
    const basisHash = stableHash(basis);
    const basisStepId = (await sql<{ id: string }>`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
      VALUES(${runId}::uuid,'assignment_work_basis','read',${JSON.stringify(args)}::jsonb,${JSON.stringify(basis)}::jsonb,${basisHash})
      RETURNING id`.execute(db)).rows[0]!.id;
    const action: WorkspaceAssignmentAction = { scope: { thread_id: threadId, school_id: schoolId, actor_user_id: user.id, student_id: learnerId },
      work, basisStepId, basisHash };
    const command = { id: randomUUID(), kind: "act", feature, observationRevision: after.revision,
      controlId: work.kind === "save_draft" ? "save-assignment-draft" : "review-submit-assignment" } satisfies WorkspaceUiCommand;
    expect(await journal.issue(reference, runId, command, [], tx => admit(tx, runId, true), destination, undefined, undefined, action)).toBe(true);
    const source = uiCapabilitySourceOf(after);
    const claim = () => journal.claim(reference, runId, command.id, tx => admit(tx, runId, true), source);
    const packet = (await journal.entry(reference, runId, command.id)).packet!;
    const stage = () => journal.accept(reference, runId, { id: command.id, status: "blocked" }, false, () => Promise.resolve(false),
      async tx => !!await admit(tx, runId, true), { requireClaim: true, capability: { root_id: rootId, receipt: { version: "2", threadId, runId,
        step: packet.step, callId: command.id, action: packet.action, inputHash: packet.inputHash, policy: original, source,
        status: "awaiting_input", execution: "not_started", verification: "inconclusive" } } });
    const marker = { thread_id: threadId, run_id: runId, root_id: rootId, call_id: command.id };
    const body = work.kind === "save_draft" ? { ...work.body, workspace_effect: marker } : { ...work.body, workspace_review: marker };
    const request = { authUser: user, sessionHash, host: "fixture.example.test", protocol: "https", headers: {
      [WORKSPACE_UI_BINDING_HEADER]: binding, [UI_CAPABILITY_PROTOCOL_HEADER]: "2", [UI_ASSIGNMENT_WORK_HEADER]: "1",
      [ASSISTANT_EXECUTION_POLICY_HEADER]: JSON.stringify(policy),
    } } as unknown as AuthenticatedRequest;
    const confirm = (payload: unknown = body, req = request, selected = learnerId) => work.kind === "save_draft"
      ? controller.saveWork(req, id, selected, payload) : controller.submit(req, id, selected, payload);
    const savedAction = async () => (await sql<{ status: string; effect_class: string; control_mode: string; receipt: unknown }>`
      SELECT status,effect_class,control_mode,receipt FROM agent_actions WHERE id=${work.body.command_id}::uuid`.execute(db)).rows[0];
    const readOnly = () => changeAssistantPolicy(db, scope, { ...client, mode: "read_only", expected_revision: mode.revision,
      generation: 2, request_id: randomUUID() }, tx => journal.revokeThread(tx, threadId));
    return { body, claim, confirm, request, savedAction, stage, readOnly };
  }

  it("exposes only a learner-owned exact proof and keeps manual edits and historical draft receipts distinct", async () => {
    const f = await fixture();
    const empty = await f.basis();
    expect(empty).toMatchObject({ expected_revision: 0, expected_manifest_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(await f.assignments.detail(f.guardian, f.id, f.learnerId)).not.toHaveProperty("draft_manifest_hash");
    expect(await f.assignments.detail(f.teacher, f.id, f.learnerId)).not.toHaveProperty("draft_manifest_hash");
    const draft = { ...empty, command_id: randomUUID(), body: "  Preserve the exact learner text.\n" };
    await expect(f.assignments.saveWork(f.guardian, f.id, f.learnerId, draft)).rejects.toThrow("Only the learner");
    await expect(f.save({ ...draft, expected_manifest_hash: "0".repeat(64) })).rejects.toThrow(/saved work changed/i);
    await expect(f.save(draft)).resolves.toMatchObject({ id: f.id, student_id: f.learnerId, revision: 1, replayed: false });
    expect((await f.detail()).draft.body).toBe(draft.body);
    const prepared = { ...await f.basis(), command_id: randomUUID(), body: "Assistant prepared response" };
    await f.save({ command_id: randomUUID(), expected_revision: 1, body: "Manual edits remain here" });
    await expect(f.save(prepared)).rejects.toThrow(/saved version changed/i);
    await expect(f.save(draft)).resolves.toMatchObject({ revision: 1, replayed: true });
    expect((await f.detail()).draft).toMatchObject({ body: "Manual edits remain here", revision: 2 });
    await expect(f.save({ ...draft, expected_assignment_revision: empty.expected_assignment_revision + 1 })).rejects.toThrow(/different assignment work/i);
    await expect(f.save({ ...prepared, expected_assignment_revision: undefined })).rejects.toThrow();
  });

  it("commits the exact saved ordered files and verifies bytes before submitting an attempt", async () => {
    const f = await fixture(), saved = "The learner entered this answer.";
    await f.save({ command_id: randomUUID(), expected_revision: 0, body: saved });
    const first = randomUUID(), second = randomUUID();
    for (const [index, file] of [first, second].entries()) {
      await f.assignments.upload(f.user, f.id, f.learnerId, { command_id: randomUUID(), expected_revision: index + 1, file_id: file },
        { filename: `synthetic-${index}.txt`, mimetype: "text/plain", data: Buffer.from(`File ${index}`) });
    }
    const work = await f.detail(), basis = await f.basis();
    expect(work.files.map(file => file.id)).toEqual([first, second]);
    const manifest = { body: saved, files: work.files.map(({ id, sha256, size_bytes }) => ({ id, sha256, size_bytes })) };
    expect(basis.expected_manifest_hash).toBe(createHash("sha256").update(JSON.stringify(manifest)).digest("hex"));
    const send = { ...basis, command_id: randomUUID(), attempt_id: randomUUID() };
    await expect(f.submit({ ...send, expected_manifest_hash: "f".repeat(64) })).rejects.toThrow(/saved work changed/i);
    const filePath = join(uploads, "learning", f.schoolId, f.id, f.learnerId, second);
    await writeFile(filePath, "WRONG!");
    await expect(f.submit(send)).rejects.toThrow(/attachment could not be verified/i);
    expect(await f.attempts()).toHaveLength(0);
    await writeFile(filePath, "File 1");
    const [firstSend, retry] = await Promise.all([f.submit(send), f.submit(send)]);
    expect([firstSend.replayed, retry.replayed].sort()).toEqual([false, true]);
    expect(firstSend).toMatchObject({ id: f.id, student_id: f.learnerId, revision: 4, attempt_id: send.attempt_id, manifest_hash: basis.expected_manifest_hash });
    expect(await f.attempts()).toEqual([{ id: send.attempt_id, body: saved, manifest_hash: basis.expected_manifest_hash }]);
    const attemptFiles = await db.selectFrom("learning_assignment_attempt_files").select("file_id").where("attempt_id", "=", send.attempt_id).orderBy("ordinal").execute();
    expect(attemptFiles).toEqual([{ file_id: first }, { file_id: second }]);
    await expect(f.submit({ ...send, expected_manifest_hash: "f".repeat(64) })).rejects.toThrow(/different assignment work/i);
  });

  it("refuses an exact submit staged before a file-set or publication revision change", async () => {
    const f = await fixture();
    await f.save({ command_id: randomUUID(), expected_revision: 0, body: "A saved response" });
    const published = await f.basis();
    const prepared = { ...published, command_id: randomUUID(), attempt_id: randomUUID() };
    const added = randomUUID();
    await f.assignments.upload(f.user, f.id, f.learnerId, { command_id: randomUUID(), expected_revision: 1, file_id: added },
      { filename: "manual-addition.txt", mimetype: "text/plain", data: Buffer.from("An attachment") });
    await expect(f.submit(prepared)).rejects.toThrow(/saved version changed/i);
    const current = await f.basis();
    expect(current.expected_manifest_hash).not.toBe(published.expected_manifest_hash);
    await expect(f.submit({ ...current, command_id: randomUUID(), attempt_id: randomUUID(),
      expected_assignment_revision: current.expected_assignment_revision + 1 })).rejects.toThrow(/saved work changed/i);
    expect(await f.attempts()).toHaveLength(0);
    expect((await f.detail()).files.map(file => file.id)).toEqual([added]);
  });

  it("claims one monitored Interactive draft through the native save handler and keeps historical proof after mode change", async () => {
    const f = await fixture(), text = "Exact response kept private";
    const work: AssignmentAssistantWork = { kind: "save_draft", assignment_id: f.id, learner_id: f.learnerId, context_kind: "class_term",
      body: { ...await f.basis(), command_id: randomUUID(), body: text } };
    const ui = await preparedWorkspace(f, work);
    await expect(ui.confirm()).rejects.toThrow(/stopped before saving/i);
    await ui.claim();
    await expect(ui.confirm({ ...ui.body, body: "Changed input" })).rejects.toThrow(/exact assignment action/i);
    await expect(ui.confirm(ui.body, { ...ui.request, host: "another.fixture.example.test" })).rejects.toThrow(/different Assistant session/i);
    await expect(ui.confirm(ui.body, ui.request, f.secondLearner.id)).rejects.toThrow();
    const proof = { id: f.id, student_id: f.learnerId, revision: 1 };
    expect(await Promise.all([ui.confirm(), ui.confirm()])).toEqual([proof, proof]);
    expect(await ui.savedAction()).toMatchObject({ status: "succeeded", effect_class: "low_impact", control_mode: "monitored", receipt: { result: proof } });
    expect((await f.detail()).draft).toMatchObject({ body: text, revision: 1 });
    await f.save({ command_id: randomUUID(), expected_revision: 1, body: "New manual text" });
    await ui.readOnly();
    await expect(ui.confirm()).resolves.toEqual(proof);
    expect((await f.detail()).draft).toMatchObject({ body: "New manual text", revision: 2 });
  });

  it("uses the existing human review and submits the exact saved attachment manifest once", async () => {
    const f = await fixture();
    await f.save({ command_id: randomUUID(), expected_revision: 0, body: "Saved response" });
    const fileId = randomUUID();
    await f.assignments.upload(f.user, f.id, f.learnerId, { command_id: randomUUID(), expected_revision: 1, file_id: fileId },
      { filename: "synthetic-proof.txt", mimetype: "text/plain", data: Buffer.from("Saved file") });
    const work: AssignmentAssistantWork = { kind: "submit", assignment_id: f.id, learner_id: f.learnerId, context_kind: "class_term",
      body: { ...await f.basis(), command_id: randomUUID(), attempt_id: randomUUID() } };
    const ui = await preparedWorkspace(f, work);
    await ui.claim();
    await expect(ui.confirm()).rejects.toThrow(/reached confirmation/i);
    await expect(ui.stage()).resolves.toEqual({ created: false, reviewStaged: true });
    await expect(ui.confirm({ ...ui.body, attempt_id: randomUUID() })).rejects.toThrow(/exact assignment action/i);
    await expect(ui.confirm(ui.body, { ...ui.request, headers: { ...ui.request.headers, [UI_ASSIGNMENT_WORK_HEADER]: undefined } }))
      .rejects.toThrow(/original Live Interactive/i);
    const [first, retry] = await Promise.all([ui.confirm(), ui.confirm()]);
    expect(first).toMatchObject({ id: f.id, student_id: f.learnerId, revision: 3, attempt_id: work.body.attempt_id, attempt_number: 1,
      manifest_hash: work.body.expected_manifest_hash });
    expect(retry).toEqual(first);
    expect(await ui.savedAction()).toMatchObject({ status: "succeeded", effect_class: "consequential", control_mode: "approval", receipt: { result: first } });
    expect(await f.attempts()).toEqual([{ id: work.body.attempt_id, body: "Saved response", manifest_hash: work.body.expected_manifest_hash }]);
    expect(await db.selectFrom("learning_assignment_attempt_files").select("file_id").where("attempt_id", "=", work.body.attempt_id).execute()).toEqual([{ file_id: fileId }]);
    await ui.readOnly();
    await expect(ui.confirm()).resolves.toEqual(first);
  });

  it("refuses a stale reviewed submission and keeps manual work editable after Read-only", async () => {
    const f = await fixture();
    await f.save({ command_id: randomUUID(), expected_revision: 0, body: "Earlier saved answer" });
    const work: AssignmentAssistantWork = { kind: "submit", assignment_id: f.id, learner_id: f.learnerId, context_kind: "class_term",
      body: { ...await f.basis(), command_id: randomUUID(), attempt_id: randomUUID() } };
    const ui = await preparedWorkspace(f, work);
    await ui.claim();
    await ui.stage();
    await f.save({ command_id: randomUUID(), expected_revision: 1, body: "Kept manual edit" });
    await expect(ui.confirm()).rejects.toThrow(/saved version changed/i);
    expect(await ui.savedAction()).toMatchObject({ status: "failed", receipt: { result: { refusal: { status: 409 } } } });
    expect(await f.attempts()).toHaveLength(0);
    const next: AssignmentAssistantWork = { ...work, body: { ...await f.basis(), command_id: randomUUID(), attempt_id: randomUUID() } };
    const paused = await preparedWorkspace(f, next);
    await paused.claim();
    await paused.stage();
    await paused.readOnly();
    await expect(paused.confirm()).rejects.toThrow();
    expect(await f.attempts()).toHaveLength(0);
    await expect(f.save({ command_id: randomUUID(), expected_revision: 2, body: "Still manually editable" })).resolves.toMatchObject({ revision: 3 });
  });
});
