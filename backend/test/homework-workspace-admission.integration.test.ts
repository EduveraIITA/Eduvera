import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, admitAssistantPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy,
} from '../src/agent/assistant-execution-policy.js';
import { stableHash } from '../src/agent/gateway.js';
import {
  UI_CAPABILITY_PROTOCOL_HEADER, type UiCapabilitySnapshot, uiCapabilityScope, uiCapabilitySourceOf,
} from '../src/agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal, type WorkspaceHomeworkEffect } from '../src/agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER, type WorkspaceUiCommand } from '../src/agent/workspace-ui-tools.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { SchoolController } from '../src/school/school.controller.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

function gate() {
  let open = () => {};
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { ready, open };
}

describe.skipIf(!isolated)('Interactive homework admission at the owning controller with PostgreSQL', () => {
  let db: DatabaseService;
  beforeAll(() => { db = new DatabaseService(); });
  afterAll(async () => { await db?.destroy(); });

  async function admittedHomework(completed: boolean) {
    const f = await createClassPracticeFixture(db);
    const item = await f.practice.publish(f.teacher, f.input());
    const { actor, id: studentId } = f.learner;
    if (!completed) await f.school.setHomeworkCompleted(actor, item.id, studentId, true);
    const detail = await f.school.exactDiaryItem(actor, item.id, studentId);
    if (detail.completed === null || detail.completed === completed) throw new Error('The synthetic homework did not start in the expected state.');
    const threadId = randomUUID(), rootId = randomUUID(), commandId = randomUUID(), sessionHash = randomUUID(), clientBinding = randomUUID();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
    const now = new Date();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: actor.id, csrf_token: randomUUID(),
      active_school_id: f.schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,student_id,portal)
      VALUES(${threadId}::uuid,${actor.id}::uuid,${f.schoolId}::uuid,${studentId}::uuid,'student')`.execute(db);
    const scope = { threadId, actorId: actor.id, institutionId: f.schoolId, childId: studentId,
      sessionHash, namespaceId: `live:${f.schoolId}`, origin: 'https://fixture.example.test' };
    const client = { presentation: 'compact', client_id: randomUUID(), view_session: randomUUID(), generation: 1 };
    const mode = await changeAssistantPolicy(db, scope, { ...client, mode: 'interactive', expected_revision: 0, request_id: randomUUID() });
    const policy = { version: mode.version, context_id: mode.context_id, revision: mode.revision, client_id: mode.client_id,
      view_session: mode.view_session!, generation: mode.generation, grant_id: mode.grant!.id };
    const uiPolicy = { contextId: mode.context_id, revision: mode.revision, grant: mode.grant!.id };
    const journal = new WorkspaceUiJournal(db);
    const reference = { rootId, binding: stableHash([sessionHash, clientBinding]) };
    const record = async (tx: Transaction<Database>, id: string) => {
      const admission = await admitAssistantPolicy(tx, scope, policy);
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Synthetic homework verification','running','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx, id, admission);
    };
    await db.transaction().execute(async tx => {
      await record(tx, rootId);
      await journal.start(tx, rootId, reference.binding, sessionHash, { policy: uiPolicy });
    });
    const admit = (tx: Transaction<Database>, id: string, effect: boolean) =>
      assertAssistantRunPolicy(tx, id, effect ? 'workspace_effect' : 'workspace_control', { lock: true, scope, reference: policy });
    const feature = 'diary.schedule';
    const definition = { id: 'learning-diary', revision: 1, variant: feature };
    const owner = { definition, instance: randomUUID(), scope: uiCapabilityScope(uiPolicy), registrationEpoch: 1 };
    const target = { definition, calendarDay: false, ownerChange: false };
    const snapshot = (): UiCapabilitySnapshot => ({
      id: randomUUID(), revision: randomUUID(), owner, observedAt: new Date().toISOString(), readiness: 'ready', values: {},
    });
    const inspect = { id: randomUUID(), kind: 'inspect', feature } satisfies WorkspaceUiCommand;
    expect(await journal.issue(reference, rootId, inspect, [], tx => admit(tx, rootId, false), target)).toBe(true);
    const source = uiCapabilitySourceOf(snapshot());
    await journal.claim(reference, rootId, inspect.id, tx => admit(tx, rootId, false), source);
    const inspectPacket = (await journal.entry(reference, rootId, inspect.id)).packet!;
    const after = snapshot();
    const observation = { feature, href: `/areas/diary?diary_item=${item.id}`, title: 'Homework detail', controls: [], revision: after.revision };
    const next = await journal.accept(reference, rootId, { id: inspect.id, status: 'applied', observation }, true,
      async (tx, runId) => { await record(tx, runId); return true; }, async tx => !!await admit(tx, rootId, false), {
        requireClaim: true, capability: { root_id: rootId, workspace: observation, receipt: { version: '2', threadId,
          runId: rootId, step: inspectPacket.step, callId: inspect.id, action: inspectPacket.action, inputHash: inspectPacket.inputHash,
          policy: uiPolicy, source, after, status: 'verified', execution: 'finished', verification: 'passed' } },
      });
    expect(next.next).toBeDefined();
    const runId = next.next!;
    const act = { id: randomUUID(), kind: 'act', feature, controlId: completed ? 'complete-homework' : 'reopen-homework',
      observationRevision: after.revision } satisfies WorkspaceUiCommand;
    const effect: WorkspaceHomeworkEffect = {
      request: { thread_id: threadId, school_id: f.schoolId, actor_user_id: actor.id, student_id: studentId,
        item_id: item.id, completed, command_id: commandId },
      expected: { completed: detail.completed, completion_revision: detail.completion_revision ?? null },
    };
    expect(await journal.issue(reference, runId, act, [], tx => admit(tx, runId, true), target, effect)).toBe(true);
    await journal.claim(reference, runId, act.id, tx => admit(tx, runId, true), uiCapabilitySourceOf(after));
    const request = (binding: string = clientBinding, selected = studentId) => ({
      authUser: actor, sessionHash, host: 'fixture.example.test', protocol: 'https',
      headers: { [WORKSPACE_UI_BINDING_HEADER]: binding, [UI_CAPABILITY_PROTOCOL_HEADER]: '2',
        [ASSISTANT_EXECUTION_POLICY_HEADER]: JSON.stringify(policy) },
      body: { ...(completed ? { student_id: selected } : {}), command: { command_id: commandId },
        workspace_admission: { thread_id: threadId, run_id: runId, root_id: rootId, call_id: act.id } },
    }) as unknown as AuthenticatedRequest;
    const controller = new SchoolController(f.school, f.events);
    const dispatch = (binding?: string, selected = studentId) => completed
      ? controller.completeHomework(request(binding, selected), item.id)
      : controller.reopenHomework(request(binding, selected), item.id, selected);
    const stop = (afterLock?: () => Promise<void>) => changeAssistantPolicy(db, scope, {
      ...client, mode: 'read_only', expected_revision: mode.revision, generation: 2, request_id: randomUUID(),
    }, async tx => {
      await afterLock?.();
      await journal.revokeThread(tx, threadId);
    });
    return { ...f, actor, item, studentId, commandId, journal, reference, runId, act, effect, dispatch, stop, controller };
  }

  it.each([true, false])('admits one completed=%s change, rejects replays and retains its historical Core receipt', async completed => {
    const f = await admittedHomework(completed);
    await expect(f.dispatch(randomUUID())).rejects.toThrow('session could not be found');
    await expect(f.dispatch(undefined, f.secondLearner.id)).rejects.toThrow('another scope');
    const attempts = await Promise.allSettled([f.dispatch(), f.dispatch()]);
    const success = attempts.filter(result => result.status === 'fulfilled');
    expect(success).toHaveLength(1);
    const receipt = await f.school.workspaceHomeworkCompletionReceipt(f.actor, f.item.id, f.studentId, completed, f.commandId, f.effect.expected);
    expect(receipt).toEqual({ item_id: f.item.id, student_id: f.studentId, completed, command_id: f.commandId, receipt_id: expect.any(String) });
    expect(success[0]).toMatchObject({ value: receipt });
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ completed });
    const { thread_id: threadId } = f.effect.request;
    expect(await f.journal.homeworkForReconciliation(threadId)).toEqual([]);
    expect(await f.journal.rootForRun(threadId, f.reference.rootId)).toBe(f.reference.rootId);
    expect(await f.journal.rootForRun(threadId, f.runId)).toBe(f.reference.rootId);
    expect(await f.journal.rootForRun(randomUUID(), f.runId)).toBeUndefined();
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, homework: 'committed' });
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, homework: 'committed' });
    const stopProgress = (await sql<{ progress: string; answer: string }>`
      SELECT progress,answer FROM agent_runs WHERE id=${f.runId}::uuid`.execute(db)).rows[0];
    expect(stopProgress).toEqual({ progress: 'Homework change recorded', answer:
      completed ? 'The app recorded the homework as completed. Open Diary for its current state.'
        : 'The app reopened the homework. Open Diary for its current state.' });
    await f.stop();
    await expect(f.dispatch()).rejects.toThrow();

    const manual = {
      authUser: f.actor, body: { command: { command_id: randomUUID() }, ...(completed ? {} : { student_id: f.studentId }) },
    } as AuthenticatedRequest;
    const reversed = completed
      ? await f.controller.reopenHomework(manual, f.item.id, f.studentId)
      : await f.controller.completeHomework(manual, f.item.id);
    expect(reversed).toEqual({ item_id: f.item.id, student_id: f.studentId, completed: !completed });
    expect(await f.school.workspaceHomeworkCompletionReceipt(f.actor, f.item.id, f.studentId, completed, f.commandId, f.effect.expected)).toEqual(receipt);
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ completed: !completed });
    const claims = await f.journal.homeworkForReconciliation(threadId);
    expect(claims).toEqual([{ rootId: f.reference.rootId, runId: f.runId, callId: f.act.id, effect: f.effect }]);
    await f.journal.reconcileHomework(threadId, claims[0]!, receipt!);
    await f.journal.reconcileHomework(threadId, claims[0]!, receipt!);
    expect(await f.journal.homeworkForReconciliation(threadId)).toEqual([]);
    expect(await f.journal.pending(f.runId, f.reference.binding)).toBeUndefined();
    const runs = (await sql<{ id: string; progress: string }>`SELECT id,progress FROM agent_runs WHERE thread_id=${threadId}::uuid`.execute(db)).rows;
    expect(runs).toHaveLength(2);
    expect(runs).toContainEqual({ id: f.runId, progress: 'Homework change recorded' });
    const effects = await db.selectFrom('event_outbox').select('id').where('school_id', '=', f.schoolId)
      .where('aggregate_type', '=', 'homework_completion').where('aggregate_id', '=', f.item.id).execute();
    expect(effects).toHaveLength(completed ? 2 : 3);
  });

  it('lets revocation win after the owning request reads the claim and leaves the admitted DELETE unapplied', async () => {
    const f = await admittedHomework(false);
    const enteredRevocation = gate(), releaseRevocation = gate(), enteredOwningHandler = gate();
    const complete = f.practice.complete.bind(f.practice);
    const instrument = vi.spyOn(f.practice, 'complete').mockImplementationOnce((...args) => {
      enteredOwningHandler.open();
      return complete(...args);
    });
    const stopping = f.stop(async () => { enteredRevocation.open(); await releaseRevocation.ready; });
    await enteredRevocation.ready;
    const executing = f.dispatch();
    try {
      await Promise.race([enteredOwningHandler.ready, executing.then(() => { throw new Error('The owning request bypassed revocation'); })]);
    } finally {
      releaseRevocation.open();
      instrument.mockRestore();
    }
    await expect(stopping).resolves.toMatchObject({ mode: 'read_only' });
    await expect(executing).rejects.toThrow();
    expect(await f.school.workspaceHomeworkCompletionReceipt(f.actor, f.item.id, f.studentId, false, f.commandId, f.effect.expected)).toBeNull();
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ completed: true });
  });

  it('rolls back admission consumption when the visible homework revision changed before dispatch', async () => {
    const f = await admittedHomework(true);
    await f.school.setHomeworkCompleted(f.actor, f.item.id, f.studentId, true);
    await f.school.setHomeworkCompleted(f.guardian, f.item.id, f.studentId, false);
    await expect(f.dispatch()).rejects.toThrow('changed after it was observed');
    expect(await f.journal.homeworkAdmission(f.reference, f.runId, f.act.id, f.effect.request)).toEqual(f.effect.expected);
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({
      completed: false, completion_revision: expect.any(String),
    });
    expect(await f.school.workspaceHomeworkCompletionReceipt(f.actor, f.item.id, f.studentId, true, f.commandId, f.effect.expected)).toBeNull();
  });

  it('reports prevention if the journal stops before the owning transaction consumes the reservation', async () => {
    const f = await admittedHomework(true);
    await expect(f.journal.stop({ ...f.reference, binding: randomUUID() })).rejects.toThrow('session could not be found');
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, homework: 'prevented' });
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, homework: 'prevented' });
    await expect(f.dispatch()).rejects.toThrow('step is stopped');
    expect(await f.school.workspaceHomeworkCompletionReceipt(f.actor, f.item.id, f.studentId, true, f.commandId, f.effect.expected)).toBeNull();
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ completed: false });
    const run = (await sql<{ progress: string }>`SELECT progress FROM agent_runs WHERE id=${f.runId}::uuid`.execute(db)).rows[0];
    expect(run?.progress).toBe('Stopped before dispatch');
  });

  it('waits for the owning transaction and reports a winning commit when Stop races its write', async () => {
    const f = await admittedHomework(true);
    const enteredOwningTransaction = gate(), releaseOwningTransaction = gate();
    const readBasis = f.practice.completionBasis.bind(f.practice);
    const instrument = vi.spyOn(f.practice, 'completionBasis').mockImplementationOnce(async (...args) => {
      enteredOwningTransaction.open();
      await releaseOwningTransaction.ready;
      return readBasis(...args);
    });
    const executing = f.dispatch();
    let stopping: ReturnType<typeof f.journal.stop>;
    try {
      await Promise.race([enteredOwningTransaction.ready, executing.then(() => { throw new Error('The owning handler did not check current state'); })]);
      stopping = f.journal.stop(f.reference);
    } finally {
      releaseOwningTransaction.open();
      instrument.mockRestore();
    }
    await expect(executing).resolves.toMatchObject({ completed: true, receipt_id: expect.any(String) });
    await expect(stopping).resolves.toEqual({ head: f.runId, homework: 'committed' });
    expect(await f.school.exactDiaryItem(f.actor, f.item.id, f.studentId)).toMatchObject({ completed: true });
  });
});
