import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { admitAssistantPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy } from '../src/agent/assistant-execution-policy.js';
import { stableHash } from '../src/agent/gateway.js';
import { uiCapabilityScope, uiCapabilitySourceOf, type UiCapabilitySnapshot } from '../src/agent/workspace-ui-capability-context.js';
import { WORKSPACE_UI_CAMPUS_REVIEW_STEP, WorkspaceUiJournal, type WorkspaceCampusReview } from '../src/agent/workspace-ui-journal.js';
import type { WorkspaceUiCommand } from '../src/agent/workspace-ui-tools.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)('exact Interactive campus review journal in PostgreSQL', () => {
  let db: DatabaseService;
  beforeAll(() => { db = new DatabaseService(); });
  afterAll(async () => { await db?.destroy(); });

  async function preparedReview() {
    const fixture = await createClassPracticeFixture(db);
    const actorId = fixture.owner.id, schoolId = fixture.schoolId;
    const threadId = randomUUID(), rootId = randomUUID(), sessionHash = randomUUID(), binding = randomUUID();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actorId).execute();
    const now = new Date();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: actorId, csrf_token: randomUUID(),
      active_school_id: schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal) VALUES(${threadId}::uuid,${actorId}::uuid,${schoolId}::uuid,'principal')`.execute(db);
    const scope = { threadId, actorId, institutionId: schoolId, childId: null, sessionHash, namespaceId: `live:${schoolId}`, origin: 'https://fixture.example.test' };
    const client = { presentation: 'compact', client_id: randomUUID(), view_session: randomUUID(), generation: 1 };
    const mode = await changeAssistantPolicy(db, scope, { ...client, mode: 'interactive', expected_revision: 0, request_id: randomUUID() });
    const reference = { rootId, binding };
    const policy = { version: mode.version, context_id: mode.context_id, revision: mode.revision, client_id: mode.client_id,
      view_session: mode.view_session!, generation: mode.generation, grant_id: mode.grant!.id };
    const uiPolicy = { contextId: mode.context_id, revision: mode.revision, grant: mode.grant!.id };
    const record = async (tx: Transaction<Database>, id: string) => {
      const admission = await admitAssistantPolicy(tx, scope, policy);
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Prepare an exact campus review','running','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx, id, admission);
      return true;
    };
    const requireInteractive = (tx: Transaction<Database>, runId: string) => assertAssistantRunPolicy(tx, runId, 'workspace_effect', {
      lock: true, scope, reference: policy,
    });
    const journal = new WorkspaceUiJournal(db);
    await db.transaction().execute(async tx => {
      await record(tx, rootId);
      await journal.start(tx, rootId, binding, sessionHash, { policy: uiPolicy, reviewRequests: '1' });
    });
    const feature = 'account.campuses';
    const definition = { id: 'campus-workspaces', revision: 1, variant: 'workspace-and-unsent-campus' };
    const owner = { definition, instance: randomUUID(), scope: uiCapabilityScope(uiPolicy), registrationEpoch: 1 };
    const target = { definition, calendarDay: false, ownerChange: false };
    const snapshot = (values: UiCapabilitySnapshot['values'] = {}): UiCapabilitySnapshot => ({
      id: randomUUID(), revision: randomUUID(), owner, observedAt: new Date().toISOString(), readiness: 'ready', values,
    });
    const finish = async (runId: string, command: WorkspaceUiCommand, prior: UiCapabilitySnapshot, after: UiCapabilitySnapshot, compareControl?: string) => {
      expect(await journal.issue(reference, runId, command, [], tx => requireInteractive(tx, runId), { ...target, ...(compareControl ? { compareControl } : {}) })).toBe(true);
      const source = uiCapabilitySourceOf(prior);
      await journal.claim(reference, runId, command.id, tx => requireInteractive(tx, runId), source);
      const packet = (await journal.entry(reference, runId, command.id)).packet!;
      const observation = { feature, href: '/more/account/campuses', title: 'Your campuses', controls: [], revision: after.revision };
      const next = await journal.accept(reference, runId, { id: command.id, status: 'applied', observation }, true, record,
        async tx => !!await requireInteractive(tx, runId), { requireClaim: true, capability: { root_id: rootId, workspace: observation,
          receipt: { version: '2', threadId, runId, step: packet.step, callId: command.id, action: packet.action, inputHash: packet.inputHash,
            policy: uiPolicy, source, after, status: 'verified', execution: 'finished', verification: 'passed' },
        } });
      expect(next.next).toBeDefined();
      return next.next!;
    };
    const form = snapshot();
    const setRunId = await finish(rootId, { id: randomUUID(), kind: 'inspect', feature }, snapshot(), form);
    const reviewedName = 'Fixture exact campus name';
    const named = snapshot({ 'campus-name': { kind: 'matches_requested_value', matches: true } });
    const runId = await finish(setRunId, { id: randomUUID(), kind: 'act', feature, controlId: 'campus-name',
      value: reviewedName, observationRevision: form.revision }, form, named, 'campus-name');
    expect(await journal.campusNameForReview(reference, runId, form.revision)).toBeUndefined();
    expect(await journal.campusNameForReview(reference, runId, named.revision)).toBe(reviewedName);
    const actionId = randomUUID(), basisStepId = randomUUID();
    const expectedCapacity = { count: 1, limit: 3 };
    await sql`INSERT INTO agent_tool_steps(id,run_id,capability,kind,input,result,snapshot_hash)
      VALUES(${basisStepId}::uuid,${runId}::uuid,'campus_workspace_capacity','read','{}'::jsonb,
      ${JSON.stringify(expectedCapacity)}::jsonb,${stableHash(expectedCapacity)})`.execute(db);
    const review: WorkspaceCampusReview = {
      scope: { thread_id: threadId, actor_user_id: actorId, school_id: schoolId, student_id: null },
      input: { name: reviewedName, request_id: actionId },
      basisStepId, expectedCapacity,
    };
    const submit = { id: randomUUID(), kind: 'act', feature, controlId: 'review-create-campus', observationRevision: named.revision } as const;
    await expect(journal.issue(reference, runId, submit, [], tx => requireInteractive(tx, runId), target, undefined,
      { ...review, input: { ...review.input, name: 'Substituted name' } })).rejects.toThrow('Prepare the exact campus name');
    expect(await journal.issue(reference, runId, submit, [], tx => requireInteractive(tx, runId), target, undefined, review)).toBe(true);
    const source = uiCapabilitySourceOf(named);
    const admission = await journal.claim(reference, runId, submit.id, tx => requireInteractive(tx, runId), source);
    expect(admission).toEqual({ admitted: true, review: { kind: 'campus_creation', actionId, name: reviewedName, expiresAt: expect.any(String) } });
    const packet = (await journal.entry(reference, runId, submit.id)).packet!;
    const stage = (enabled = true) => journal.accept(reference, runId, { id: submit.id, status: 'blocked' }, false,
      () => Promise.reject(new Error('A review request must not continue the model run.')), async tx => enabled && !!await requireInteractive(tx, runId), {
        requireClaim: true, capability: { root_id: rootId, receipt: { version: '2', threadId, runId, step: packet.step, callId: submit.id,
          action: packet.action, inputHash: packet.inputHash, policy: uiPolicy, source, status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' } },
      });
    const preflight = (input = review.input) => journal.workspaceCampusReviewAdmission(reference, runId, submit.id, review.scope, input);
    const confirm = (dispatch: (capacity: typeof expectedCapacity) => Promise<string>) => db.transaction().execute(async tx => {
      await requireInteractive(tx, runId);
      return journal.consumeCampusReview(tx, reference, runId, submit.id, review.scope, review.input, dispatch);
    });
    const state = async () => (await sql<{ run_status: string; action_status: string | null; receipt: unknown }>`
      SELECT run.status AS run_status, action.status AS action_status, action.receipt AS receipt
      FROM agent_runs run LEFT JOIN agent_actions action ON action.run_id=run.id WHERE run.id=${runId}::uuid`.execute(db)).rows[0]!;
    return { journal, reference, review, runId, submit, stage, preflight, confirm, state };
  }

  it('requires the mounted app pause and retains one same-input committed history across duplicate approval requests', async () => {
    const f = await preparedReview();
    expect(await f.state()).toEqual({ run_status: 'completed', action_status: null, receipt: null });
    await expect(f.preflight()).rejects.toThrow('has not reached the confirmation');
    await expect(f.stage(false)).rejects.toThrow('stopped before the confirmation');
    await expect(f.stage()).resolves.toEqual({ created: false, reviewStaged: true });
    await expect(f.stage()).resolves.toEqual({ created: false, reviewStaged: true });
    expect(await f.state()).toEqual({ run_status: 'confirmation', action_status: 'pending', receipt: null });
    await expect(f.preflight({ ...f.review.input, name: 'Different name' })).rejects.toThrow('not admitted');
    await expect(f.preflight()).resolves.toEqual({});
    const marker = (await sql<{ input: unknown }>`SELECT input FROM agent_tool_steps WHERE run_id=${f.runId}::uuid
      AND capability=${WORKSPACE_UI_CAMPUS_REVIEW_STEP}`.execute(db)).rows;
    expect(marker).toEqual([{ input: { action_id: f.review.input.request_id, root_id: f.reference.rootId, call_id: f.submit.id } }]);
    await expect(f.confirm(() => Promise.reject(new Error('Owning action rolled back')))).rejects.toThrow('rolled back');
    expect(await f.state()).toEqual({ run_status: 'confirmation', action_status: 'pending', receipt: null });
    const schoolId = randomUUID();
    const dispatch = vi.fn((capacity: typeof f.review.expectedCapacity) => {
      expect(capacity).toEqual(f.review.expectedCapacity);
      return Promise.resolve(schoolId);
    });
    expect(await Promise.all([f.confirm(dispatch), f.confirm(dispatch)])).toEqual([schoolId, schoolId]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    await expect(f.preflight()).resolves.toEqual({ schoolId });
    await expect(f.stage()).rejects.toThrow('already finished');
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, review: 'committed' });
    expect(await f.state()).toMatchObject({ run_status: 'completed', action_status: 'succeeded', receipt: { result: { school_id: schoolId } } });
  });

  it('lets Stop dismiss the exact pending approval without running its owning action', async () => {
    const f = await preparedReview();
    await f.stage();
    expect(await f.journal.stop(f.reference)).toEqual({ head: f.runId, review: 'prevented' });
    const dispatch = vi.fn(() => Promise.resolve(randomUUID()));
    await expect(f.confirm(dispatch)).rejects.toThrow('expired or was dismissed');
    await expect(f.stage()).rejects.toThrow('stopped before the confirmation');
    expect(dispatch).not.toHaveBeenCalled();
    expect(await f.state()).toMatchObject({ run_status: 'completed', action_status: 'rejected' });
  });

  it('retains the owning receipt when Stop races an already admitted owning transaction', async () => {
    const f = await preparedReview();
    await f.stage();
    const schoolId = randomUUID();
    let entered!: () => void, commit!: () => void;
    const dispatched = new Promise<void>(resolve => { entered = resolve; });
    const allowCommit = new Promise<void>(resolve => { commit = resolve; });
    const confirming = f.confirm(async () => { entered(); await allowCommit; return schoolId; });
    await dispatched;
    const stopped = f.journal.stop(f.reference);
    commit();
    await expect(confirming).resolves.toBe(schoolId);
    await expect(stopped).resolves.toEqual({ head: f.runId, review: 'committed' });
    await expect(f.preflight()).resolves.toEqual({ schoolId });
    expect(await f.state()).toMatchObject({ run_status: 'completed', action_status: 'succeeded', receipt: { result: { school_id: schoolId } } });
  });
});
