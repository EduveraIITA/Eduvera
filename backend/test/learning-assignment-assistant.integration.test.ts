import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assignmentWorkProjection } from "../src/agent/assignment-work.js";
import { CAPABILITIES, type AgentScope } from "../src/agent/catalogue.js";
import { assignmentResponseCodeUnits, assignmentResponseText } from "../src/learning/assignment-response.contract.js";
import type { AuthenticatedRequest } from "../src/common/request.js";
import { DatabaseService } from "../src/database/database.service.js";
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

  it("preserves the exact maximum escaped Unicode draft through the Assistant API capability and owning readback", async () => {
    const f = await fixture();
    const shared = await import(new URL("../../packages/contracts/src/assignment-response.ts", import.meta.url).href) as {
      assignmentResponseCodeUnits: number;
      assignmentResponseValue(value: unknown): boolean;
    };
    const suffix = ' \u0001"\\\nअ😀界\n';
    const body = '\u0001'.repeat(assignmentResponseCodeUnits - suffix.length) + suffix;
    expect(body).toHaveLength(12_000);
    expect(shared.assignmentResponseCodeUnits).toBe(assignmentResponseCodeUnits);
    for (const candidate of [body, body + "!", "\0", "\ud800"]) {
      expect(shared.assignmentResponseValue(candidate)).toBe(assignmentResponseText.safeParse(candidate).success);
    }

    const capability = CAPABILITIES.find(item => item.name === "save_assignment_draft")!;
    expect(capability.contract.control).toBe("monitored");
    expect(() => capability.parseArguments!({ id: f.id, response: body + "!" })).toThrow();
    expect(() => capability.parseArguments!({ id: f.id, response: "\ud800" })).toThrow();
    const scope: AgentScope = { userId: f.user.id, schoolId: f.schoolId, studentId: f.learnerId,
      portal: "student", permissions: ["ai.use"], timezone: "UTC" };
    const args = capability.parseArguments!({ id: f.id, response: body });
    const source = { id: f.id, context: "self" as const, context_id: f.learnerId, page: 1 };
    const { basis } = assignmentWorkProjection(await f.detail(), source, f.schoolId, f.learnerId);
    const input = { ...capability.prepare!.bind(args, basis, scope), basis_id: randomUUID() };
    const command = capability.request!(input, scope, randomUUID());
    expect(command).toMatchObject({ method: "PUT", path: `/learning/assignments/${f.id}/work/${f.learnerId}/` });
    const payload = JSON.parse(JSON.stringify(command.body));
    const request = { authUser: f.user } as AuthenticatedRequest;
    const controller = new LearningAssignmentsController(f.assignments);
    const [first, retry] = await Promise.all([
      controller.saveWork(request, f.id, f.learnerId, payload),
      controller.saveWork(request, f.id, f.learnerId, payload),
    ]);
    expect([first.replayed, retry.replayed].sort()).toEqual([false, true]);
    const saved = await controller.work(request, f.id, f.learnerId);
    expect(saved).toMatchObject({ draft: { body, revision: 1 } });
    expect(await f.attempts()).toHaveLength(0);
  });

  it("rejects retired execution payloads at both owning endpoints and preserves ordinary manual work", async () => {
    const f = await fixture();
    const controller = new LearningAssignmentsController(f.assignments);
    const request = { authUser: f.user } as AuthenticatedRequest;
    const dispatch = { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() };
    const draft = { ...await f.basis(), command_id: randomUUID(), body: "Ordinary learner draft" };
    await expect(controller.saveWork(request, f.id, f.learnerId, { ...draft, workspace_effect: dispatch })).rejects.toThrow(/Unrecognized key/i);
    expect((await f.detail()).draft.revision).toBe(0);
    await expect(controller.saveWork(request, f.id, f.learnerId, draft)).resolves.toMatchObject({ revision: 1, replayed: false });

    const submit = { ...await f.basis(), command_id: randomUUID(), attempt_id: randomUUID() };
    await expect(controller.submit(request, f.id, f.learnerId, { ...submit, workspace_review: dispatch })).rejects.toThrow(/Unrecognized key/i);
    expect(await f.attempts()).toHaveLength(0);
    expect((await f.detail()).draft).toMatchObject({ revision: 1, body: draft.body });
  });
});
