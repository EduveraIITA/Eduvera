import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { createLearningAssignmentFixture } from "./learning-assignments.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/assignment_unused_test";
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 3 }) }) }) as DatabaseService;
afterAll(() => db.destroy());
describe.skipIf(!enabled)("individual assignment owning-domain lifecycle", () => {
  it("admits class assignments and learner submissions on the class campus date without changing the deadline clock", async () => {
    const f = await createLearningAssignmentFixture(db);
    const day = new Date(Date.parse(f.date) + 86400000).toISOString().slice(0, 10);
    const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
    await db.updateTable("schools").set({ timezone: "Pacific/Honolulu" }).where("id", "=", f.schoolId).execute();
    const site = await db.insertInto("institution_campuses").values({
      school_id: f.schoolId, name: "Eastern teaching site", code: "ASSIGN-EAST", campus_type: "branch",
      timezone: "Pacific/Kiritimati", created_by: f.owner.id, updated_by: f.owner.id,
    }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("class_campus_placements").values({
      school_id: f.schoolId, class_section_id: f.classId, campus_id: site.id, effective_from: day, assigned_by: f.owner.id,
    }).execute();
    await db.updateTable("enrollments").set({ enrolled_on: day }).where("student_id", "=", f.learner.id).execute();
    await db.updateTable("enrollments").set({ enrolled_on: next }).where("student_id", "=", f.secondLearner.id).execute();
    await db.updateTable("academic_terms").set({ starts_on: day, ends_on: next }).where("id", "=", f.termId).execute();
    const now = new Date(day + "T00:00:00Z");
    await executionEnvironmentStorage.run(createLiveExecutionEnvironment({
      institution_id: f.schoolId, clock: { now: () => now, nowIso: () => now.toISOString() },
    }), async () => {
      const options = await f.assignments.list(f.teacher, { class_section_id: f.classId });
      expect(options).toMatchObject({ timezone: "Pacific/Honolulu", terms: [expect.objectContaining({ id: f.termId })] });
      const input = f.input({ due_at: new Date(now.getTime() + 3600000).toISOString() });
      const saved = await f.assignments.save(f.teacher, input);
      const preview = await f.assignments.detail(f.teacher, input.assignment_id);
      expect(preview).toMatchObject({ timezone: "Pacific/Honolulu", publication_preview: { count: 1 } });
      if (preview.context !== "class" || !preview.publication_preview) throw new Error("Expected a class audience");
      const command = { command_id: randomUUID(), expected_revision: saved.revision, audience_hash: preview.publication_preview.audience_hash };
      const published = await f.assignments.publish(f.teacher, input.assignment_id, command);
      expect(published).toMatchObject({ audience_count: 1 });
      expect(await f.assignments.publish(f.teacher, input.assignment_id, command)).toMatchObject({ audience_count: 1, replayed: true });
      expect(await db.selectFrom("learning_assignment_audience").select("student_id").where("assignment_id", "=", input.assignment_id).execute())
        .toEqual([{ student_id: f.learner.id }]);
      await f.assignments.saveWork(f.learner.actor, input.assignment_id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Eastern class-day submission" });
      await f.assignments.submit(f.learner.actor, input.assignment_id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
      await expect(f.assignments.detail(f.secondLearner.actor, input.assignment_id, f.secondLearner.id)).rejects.toThrow("published work");
      const stored = await db.selectFrom("learning_assignments").select("due_at").where("id", "=", input.assignment_id).executeTakeFirstOrThrow();
      expect(new Date(stored.due_at!).toISOString()).toBe(input.due_at);
    });
  });

  it("keeps class assignments in their teaching calendar from authoring through frozen learner history", async () => {
    const f = await createLearningAssignmentFixture(db);
    const term = await db.selectFrom("academic_terms").select(["academic_year", "name", "starts_on", "ends_on", "attendance_threshold"])
      .where("id", "=", f.termId).executeTakeFirstOrThrow();
    const calendar = await db.insertInto("academic_calendars").values({ school_id: f.schoolId, name: "Degree calendar" })
      .returning("id").executeTakeFirstOrThrow();
    await db.updateTable("academic_terms").set({ calendar_id: calendar.id }).where("id", "=", f.termId).execute();
    await db.updateTable("class_sections").set({ calendar_id: calendar.id }).where("id", "=", f.classId).execute();
    const insert = (calendarId: string | null, kind: "teaching" | "intake", name = term.name) =>
      db.insertInto("academic_terms").values({ ...term, name, school_id: f.schoolId, calendar_id: calendarId, period_kind: kind })
        .returning("id").executeTakeFirstOrThrow();
    const parallel = await insert(null, "teaching");
    const intake = await insert(calendar.id, "intake");
    const alternate = await insert(calendar.id, "teaching", "Another block");
    await db.insertInto("enrollments").values({ student_id: f.secondLearner.id, class_section_id: f.classId,
      term_id: alternate.id, roll_number: 1, enrolled_on: f.date }).execute();
    const options = await f.assignments.list(f.teacher, { class_section_id: f.classId });
    expect(options).toMatchObject({ context: "class", terms: expect.arrayContaining([
      expect.objectContaining({ id: f.termId, starts_on: term.starts_on, ends_on: term.ends_on }),
      expect.objectContaining({ id: alternate.id }),
    ]) });
    expect(options.context === "class" && options.terms.map(option => option.id).sort()).toEqual([f.termId, alternate.id].sort());
    for (const termId of [parallel.id, intake.id]) {
      const input = f.input({ term_id: termId });
      await expect(f.assignments.save(f.teacher, input)).rejects.toThrow("Choose a current teaching period for this class");
      expect(await db.selectFrom("learning_assignments").select("id").where("id", "=", input.assignment_id).execute()).toEqual([]);
    }
    const input = f.input({ term_id: alternate.id });
    const saved = await f.assignments.save(f.teacher, input);
    const preview = await f.assignments.detail(f.teacher, input.assignment_id);
    expect(preview).toMatchObject({ publication_preview: { count: 1 } });
    if (preview.context !== "class" || !preview.publication_preview) throw new Error("Expected a scoped publication preview");
    const request = { command_id: randomUUID(), expected_revision: saved.revision, audience_hash: preview.publication_preview.audience_hash };
    await db.updateTable("class_sections").set({ calendar_id: null }).where("id", "=", f.classId).execute();
    await expect(f.assignments.publish(f.teacher, input.assignment_id, request)).rejects.toThrow("Choose a current teaching period for this class");
    await db.updateTable("class_sections").set({ calendar_id: calendar.id }).where("id", "=", f.classId).execute();
    expect(await f.assignments.publish(f.teacher, input.assignment_id, request)).toMatchObject({ audience_count: 1 });
    const work = { command_id: randomUUID(), expected_revision: 0, body: "Exact scoped submission." };
    await f.assignments.saveWork(f.secondLearner.actor, input.assignment_id, f.secondLearner.id, work);
    const submission = { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() };
    await f.assignments.submit(f.secondLearner.actor, input.assignment_id, f.secondLearner.id, submission);
    await db.updateTable("class_sections").set({ calendar_id: null }).where("id", "=", f.classId).execute();
    expect(await f.assignments.publish(f.teacher, input.assignment_id, request)).toMatchObject({ audience_count: 1, replayed: true });
    expect(await f.assignments.submit(f.secondLearner.actor, input.assignment_id, f.secondLearner.id, submission))
      .toMatchObject({ attempt_id: submission.attempt_id, replayed: true });
    await db.updateTable("enrollments").set({ is_active: false, inactive_from: f.date, exit_kind: "withdrawn",
      exit_reason: "Synthetic calendar transfer", ended_at: new Date(), ended_by: f.owner.id })
      .where("student_id", "=", f.secondLearner.id).where("term_id", "=", alternate.id).execute();
    expect(await f.assignments.detail(f.secondLearner.actor, input.assignment_id, f.secondLearner.id))
      .toMatchObject({ can_write: false, attempts: [{ body: work.body }] });
    await expect(f.assignments.detail(f.learner.actor, input.assignment_id, f.learner.id)).rejects.toThrow("published work");
    await expect(f.assignments.saveWork(f.secondLearner.actor, input.assignment_id, f.secondLearner.id,
      { ...work, command_id: randomUUID(), expected_revision: 1 })).rejects.toThrow("current class enrollment no longer allows changes");
  });

  it("saves a durable private draft, submits exactly once, returns changes and closes a second immutable attempt", async () => {
    const f = await createLearningAssignmentFixture(db), source = await f.publish(), id = source.assignment_id;
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ assignment_id: id, action: "submit", stream: "needs_me", due_at: null }));
    const save = { command_id: randomUUID(), expected_revision: 0, body: "for (let i = 0; i < 10; i++) print(i)" };
    expect(await f.assignments.saveWork(f.learner.actor, id, f.learner.id, save)).toMatchObject({ revision: 1, replayed: false });
    expect(await f.assignments.saveWork(f.learner.actor, id, f.learner.id, save)).toMatchObject({ revision: 1, replayed: true });
    const guardianDraft = await f.assignments.detail(f.guardian, id, f.learner.id);
    expect(guardianDraft).toMatchObject({ draft: null, files: [], attempts: [], can_write: false });
    expect(await f.assignments.detail(f.teacher, id, f.learner.id)).toMatchObject({ draft: null, files: [], attempts: [] });
    const submit = { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() };
    const receipt = await f.assignments.submit(f.learner.actor, id, f.learner.id, submit);
    expect(receipt).toMatchObject({ attempt_number: 1, replayed: false });
    expect(await f.assignments.submit(f.learner.actor, id, f.learner.id, submit)).toMatchObject({ ...receipt, replayed: true });
    expect(await f.assignments.projectWork(f.teacher)).toContainEqual(expect.objectContaining({ assignment_id: id, action: "review", message_id: expect.any(String), due_at: null }));
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ assignment_id: id, stream: "waiting", state: "waiting_for_review", due_at: null }));
    const traceInput = await db.selectFrom('learning_assignments').select(['school_id','revision']).where('id','=',id).executeTakeFirstOrThrow();
    const message = await db.selectFrom('learning_assignment_attempts').select('review_message_id').where('id','=',submit.attempt_id).executeTakeFirstOrThrow();
    const exact = {school_id:traceInput.school_id, source_domain:'learning_assignments', source_record_id:submit.attempt_id,
      source_revision:traceInput.revision, event_type:'learning.assignment.submitted', message_id:message.review_message_id!};
    await db.transaction().execute(async tx=>{
      const single=await f.core.findExactTrace(tx,exact);
      expect(single).toMatchObject({message_id:exact.message_id,message_open:true});
      expect(await f.core.findExactTraces(tx,[exact,{...exact,source_record_id:randomUUID()},exact])).toEqual([single,null,single]);
    });
    await expect(f.assignments.saveWork(f.learner.actor, id, f.learner.id, { ...save, command_id: randomUUID(), expected_revision: 1 })).rejects.toThrow("saved version changed");
    const changes = { command_id: randomUUID(), expected_revision: 1, review_id: randomUUID(), attempt_id: submit.attempt_id,
      decision: "request_changes", feedback: "Explain why the loop stops at ten, then submit again." };
    await f.assignments.review(f.teacher, id, f.learner.id, changes);
    expect(await f.assignments.projectWork(f.teacher)).toEqual([]);
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ assignment_id: id, action: "revise", stream: "needs_me" }));
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 2, body: "The loop stops when i reaches 10." });
    const second = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 3, attempt_id: randomUUID() });
    await f.assignments.review(f.teacher, id, f.learner.id, { command_id: randomUUID(), expected_revision: 2, review_id: randomUUID(), attempt_id: second.attempt_id,
      decision: "reviewed", feedback: "The stopping condition is now clear." });
    expect(await f.assignments.projectWork(f.teacher)).toEqual([]);
    const own = await f.assignments.detail(f.learner.actor, id, f.learner.id);
    expect(own).toMatchObject({ state: "reviewed", can_write: false, attempts: [{ attempt_number: 2, review: { decision: "reviewed" } }, { attempt_number: 1, body: save.body, review: { decision: "request_changes" } }] });
    expect((await f.assignments.projectWork(f.learner.actor)).filter(item => item.assignment_id === id)).toEqual([]);
    // Earlier replay cannot create a new attempt or resurrect a closed obligation.
    await f.assignments.submit(f.learner.actor, id, f.learner.id, submit);
    expect(await db.selectFrom("learning_assignment_attempts").select("id").where("assignment_id", "=", id).execute()).toHaveLength(2);
    const commands = await db.selectFrom("campus_model_commands").select("safe_context").where("school_id", "=", f.schoolId).execute();
    expect(JSON.stringify(commands)).not.toContain(save.body); expect(JSON.stringify(commands)).not.toContain(changes.feedback);
    await expect(sql`UPDATE learning_assignment_attempts SET body='changed' WHERE id=${submit.attempt_id}::uuid`.execute(db)).rejects.toThrow("immutable");
  });

  it("keeps due separate from cutoff and enforces mode, attempt limit, frozen audience and stale/changed commands", async () => {
    const f = await createLearningAssignmentFixture(db), due = new Date(Date.now() - 60000).toISOString();
    const source = await f.publish({ due_at: due, submission_mode: "text", max_attempts: 1 }), id = source.assignment_id;
    const save = { command_id: randomUUID(), expected_revision: 0, body: "My answer" };
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, save);
    await expect(f.assignments.saveWork(f.learner.actor, id, f.learner.id, { ...save, body: "Changed" })).rejects.toThrow("different assignment");
    await expect(f.assignments.saveWork(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Stale" })).rejects.toThrow();
    const submit = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
    expect(await f.assignments.detail(f.learner.actor, id, f.learner.id)).toMatchObject({ attempts: [{ late: true }] });
    await expect(f.assignments.review(f.teacher, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, review_id: randomUUID(), attempt_id: submit.attempt_id,
      decision: "request_changes", feedback: "Another attempt" })).rejects.toThrow("attempt limit");
    // A new learner enrolled after publication does not acquire this historical source.
    await db.updateTable("enrollments").set({ is_active: false, inactive_from: f.date, exit_kind: "withdrawn", exit_reason: "Synthetic audience test", ended_at: new Date(), ended_by: f.owner.id }).where("student_id", "=", f.secondLearner.id).execute();
    const later = await f.publish();
    await db.insertInto("enrollments").values({ student_id: f.secondLearner.id, class_section_id: f.classId, term_id: f.termId, roll_number: 2, enrolled_on: f.date }).execute();
    await expect(f.assignments.detail(f.secondLearner.actor, later.assignment_id, f.secondLearner.id)).rejects.toThrow("published work");
    const cutoffAt = new Date(Date.now() + 60000).toISOString();
    const cutoffSource = await f.publish({ cutoff_at: cutoffAt });
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({assignment_id:cutoffSource.assignment_id,next_transition_at:new Date(Date.parse(cutoffAt)+1).toISOString()}));
    expect((await f.assignments.projectWork(f.teacher)).some(item=>item.assignment_id===cutoffSource.assignment_id&&item.next_transition_at)).toBe(false);
    await f.assignments.saveWork(f.learner.actor, cutoffSource.assignment_id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Saved before cutoff" });
    const world = createLiveExecutionEnvironment({ institution_id: f.schoolId, clock: { now: () => new Date(Date.parse(cutoffAt) + 1000), nowIso: () => new Date(Date.parse(cutoffAt) + 1000).toISOString() } });
    await executionEnvironmentStorage.run(world, async () => {
      expect((await f.assignments.projectWork(f.learner.actor)).some(item=>item.assignment_id===cutoffSource.assignment_id)).toBe(false);
      await expect(f.assignments.submit(f.learner.actor, cutoffSource.assignment_id, f.learner.id,
        { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() })).rejects.toThrow("cutoff has passed");
      expect(await f.assignments.detail(f.learner.actor, cutoffSource.assignment_id, f.learner.id)).toMatchObject({ draft: { body: "Saved before cutoff" }, attempts: [] });
    });
  });

  it("denies unrelated/admin/guardian writers, revoked reviewers and ended current endpoints without erasing history", async () => {
    const f = await createLearningAssignmentFixture(db), source = await f.publish(), id = source.assignment_id;
    for (const actor of [f.owner, f.otherTeacher, f.guardian]) await expect(f.assignments.save(actor, f.input())).rejects.toThrow();
    for (const actor of [f.owner, f.otherTeacher, f.secondLearner.actor]) await expect(f.assignments.detail(actor, id, f.learner.id)).rejects.toThrow();
    await expect(f.assignments.saveWork(f.guardian, id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Not my submission" })).rejects.toThrow("Only the learner");
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Retain my submission" });
    const submit = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
    await db.updateTable("staff_responsibility_assignments").set({ status: "revoked" }).where("id", "=", f.assignmentId).execute();
    await expect(f.assignments.detail(f.teacher, id, f.learner.id)).rejects.toThrow("authority");
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ attempt_id: submit.attempt_id, state: "needs_reassignment" }));
    expect(await f.assignments.projectWork(f.teacher)).toEqual([]);
    await db.updateTable("enrollments").set({ is_active: false, inactive_from: f.date, exit_kind: "withdrawn", exit_reason: "Synthetic history test", ended_at: new Date(), ended_by: f.owner.id }).where("student_id", "=", f.learner.id).execute();
    expect(await f.assignments.detail(f.learner.actor, id, f.learner.id)).toMatchObject({ attempts: [{ body: "Retain my submission" }], can_write: false });
    await db.transaction().execute(tx => f.core.closeAccountEndpoint(tx, { school_id: f.schoolId, endpoint_id: f.learner.endpoint.endpoint_id,
      actor_user_id: f.owner.id, expected_revision: 1, effective_at: new Date().toISOString(), disposition: "ended", reason: "Synthetic identity revocation",
      source_domain: "people", source_record_id: f.learner.personId, source_revision: 1, idempotency_key: `assignment-end:${randomUUID()}` }));
    await expect(f.assignments.detail(f.learner.actor, id, f.learner.id)).rejects.toThrow("account link");
  });

  it("rolls back source and handoff when outcome fails and rejects audience changes after publication review", async () => {
    const f = await createLearningAssignmentFixture(db), data = f.input();
    const failure = vi.spyOn(f.core, "completeDomainCommand").mockRejectedValueOnce(new Error("Injected outcome failure"));
    await expect(f.assignments.save(f.teacher, data)).rejects.toThrow("Injected outcome failure"); failure.mockRestore();
    expect(await db.selectFrom("learning_assignments").select("id").where("id", "=", data.assignment_id).executeTakeFirst()).toBeUndefined();
    await f.assignments.save(f.teacher, data);
    const preview = await f.assignments.detail(f.teacher, data.assignment_id);
    if (preview.context !== "class") throw new Error("Expected class preview");
    await db.updateTable("enrollments").set({ revision: 2 }).where("student_id", "=", f.learner.id).execute();
    await expect(f.assignments.publish(f.teacher, data.assignment_id, { command_id: randomUUID(), expected_revision: 1, audience_hash: preview.publication_preview!.audience_hash })).rejects.toThrow("audience changed");
    expect(await db.selectFrom("learning_assignment_audience").select("student_id").where("assignment_id", "=", data.assignment_id).execute()).toEqual([]);
  });

  it("returns exact obsolete proof only after receipt lookup and prevents a delayed old draft from applying after changes", async () => {
    const f = await createLearningAssignmentFixture(db), source = await f.publish(), id = source.assignment_id;
    const original = { command_id: randomUUID(), expected_revision: 0, body: "Accepted draft" };
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, original);
    const delayed = { command_id: randomUUID(), expected_revision: 1, body: "Never accepted stale edit" };
    const submit = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
    // Exact accepted receipt wins despite the later submission/draft revision.
    expect(await f.assignments.saveWork(f.learner.actor, id, f.learner.id, original)).toMatchObject({ revision: 1, replayed: true });
    const obsolete = async () => {
      try { await f.assignments.saveWork(f.learner.actor, id, f.learner.id, delayed); throw new Error("Expected obsolete command"); }
      catch (cause) { expect(cause).toHaveProperty("getResponse"); return (cause as { getResponse: () => unknown }).getResponse(); }
    };
    expect(await obsolete()).toMatchObject({ code: "assignment_revision_obsolete", fields: { assignment_obsolete: {
      receipt_state: "absent", source_id: id, command_id: delayed.command_id, expected_revision: 1, current_revision: 2,
    } } });
    await f.assignments.review(f.teacher, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, review_id: randomUUID(), attempt_id: submit.attempt_id,
      decision: "request_changes", feedback: "Add the explanation." });
    expect(await obsolete()).toMatchObject({ code: "assignment_revision_obsolete" });
    expect(await f.assignments.detail(f.learner.actor, id, f.learner.id)).toMatchObject({ draft: { body: original.body, revision: 2 } });
  });

  it("retains unavailable protocol work as Waiting and never offers actionable closed review/revision", async () => {
    const f = await createLearningAssignmentFixture(db), source = await f.publish(), id = source.assignment_id;
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Response" });
    const submit = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
    const attempt = await db.selectFrom("learning_assignment_attempts").selectAll().where("id", "=", submit.attempt_id).executeTakeFirstOrThrow();
    await db.updateTable("campus_model_operational_messages").set({ state: "cancelled" }).where("id", "=", attempt.review_message_id!).execute();
    expect(await f.assignments.projectWork(f.teacher)).toEqual([]);
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ assignment_id: id, stream: "waiting", state: "route_unavailable" }));
    expect(await f.assignments.detail(f.teacher, id, f.learner.id)).toMatchObject({ can_review: false });
    await expect(f.assignments.review(f.teacher, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, review_id: randomUUID(), attempt_id: submit.attempt_id,
      decision: "reviewed", feedback: "Must not accept a cancelled handoff" })).rejects.toThrow("handoff is unavailable");
    // Synthetic protocol recovery for the test only; no production reopen operation is implied.
    await db.updateTable("campus_model_operational_messages").set({ state: "queued" }).where("id", "=", attempt.review_message_id!).execute();
    await f.assignments.review(f.teacher, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, review_id: randomUUID(), attempt_id: submit.attempt_id,
      decision: "request_changes", feedback: "Explain the condition." });
    const updated = await db.selectFrom("learning_assignment_attempts").select("revision_message_id").where("id", "=", submit.attempt_id).executeTakeFirstOrThrow();
    await db.updateTable("campus_model_operational_messages").set({ state: "dead_letter" }).where("id", "=", updated.revision_message_id!).execute();
    expect(await f.assignments.projectWork(f.learner.actor)).toContainEqual(expect.objectContaining({ action: "revise", stream: "waiting", state: "route_unavailable", owner_user_id: f.teacher.id, reviewer_label: "Meera Practice Fixture" }));
    expect(await f.assignments.detail(f.learner.actor, id, f.learner.id)).toMatchObject({ can_write: true, can_submit: false });
    await expect(f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 2, attempt_id: randomUUID() })).rejects.toThrow("revision handoff is unavailable");
    expect(await f.assignments.projectWork(f.otherTeacher)).toEqual([]); expect(await f.assignments.projectWork(f.owner)).toEqual([]);
  });

  it("rechecks source-aware refresh/replay access after reviewer or guardian authority changes and rejects forged events", async () => {
    const f = await createLearningAssignmentFixture(db), source = await f.publish(), id = source.assignment_id;
    const publication=await db.selectFrom("event_outbox").select("audience_user_ids").where("school_id","=",f.schoolId).where("aggregate_id","=",id).where("event_type","=","diary.updated").where(sql<boolean>`payload->>'action'='published'`).executeTakeFirstOrThrow();
    expect(publication.audience_user_ids).toContain(f.learner.actor.id);
    expect(publication.audience_user_ids).toContain(f.guardian.id);
    expect(publication.audience_user_ids).not.toContain(f.otherTeacher.id);
    expect(publication.audience_user_ids).toContain(f.secondLearner.actor.id);
    expect(publication.audience_user_ids).not.toContain(f.owner.id);
    await f.assignments.saveWork(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 0, body: "Private accepted work" });
    const submit = await f.assignments.submit(f.learner.actor, id, f.learner.id, { command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID() });
    const payload = { assignment_id: id, student_id: f.learner.id, attempt_id: submit.attempt_id };
    const submitted=await db.selectFrom("event_outbox").select("audience_user_ids").where("school_id","=",f.schoolId).where("aggregate_id","=",id).where("event_type","=","diary.updated").where(sql<boolean>`payload->>'attempt_id'=${submit.attempt_id}`).executeTakeFirstOrThrow();
    expect(submitted.audience_user_ids).toContain(f.guardian.id);
    expect(submitted.audience_user_ids).not.toContain(f.secondLearner.actor.id);
    const allowed = async (userId: string, name = "diary.updated", value: unknown = payload) => (await sql<{ allowed: boolean }>`SELECT event_user_is_authorized(${f.schoolId}::uuid,${name},${JSON.stringify(value)}::jsonb,${userId}::uuid) AS allowed`.execute(db)).rows[0]!.allowed;
    expect(await allowed(f.teacher.id)).toBe(true); expect(await allowed(f.learner.actor.id)).toBe(true); expect(await allowed(f.guardian.id)).toBe(true);
    expect(await allowed(f.owner.id)).toBe(false); expect(await allowed(f.otherTeacher.id)).toBe(false); expect(await allowed(f.secondLearner.actor.id)).toBe(false);
    expect(await allowed(f.teacher.id, "learning.assignment.unknown")).toBe(false);
    expect(await allowed(f.teacher.id, "diary.updated", { ...payload, student_id: f.secondLearner.id })).toBe(false);
    await db.updateTable("staff_responsibility_assignments").set({ status: "revoked" }).where("id", "=", f.assignmentId).execute();
    expect(await allowed(f.teacher.id)).toBe(false);
    await db.deleteFrom("guardian_relationships").where("school_id", "=", f.schoolId).where("student_id", "=", f.learner.id).execute();
    expect(await allowed(f.guardian.id)).toBe(false); expect(await allowed(f.learner.actor.id)).toBe(true);
    await expect(db.insertInto("event_outbox").values({ school_id: f.schoolId, event_type: "diary.updated", aggregate_type: "learning_assignment", aggregate_id: randomUUID(),
      audience_user_ids: [f.teacher.id], payload, idempotency_key: randomUUID() }).execute()).rejects.toThrow("does not match");
    await expect(db.insertInto("event_outbox").values({ school_id: f.schoolId, event_type: "learning.assignment.unknown", aggregate_type: "learning_assignment", aggregate_id: id,
      audience_user_ids: [], payload, idempotency_key: randomUUID() }).execute()).rejects.toThrow("Unknown assignment event schema");
  });
});
