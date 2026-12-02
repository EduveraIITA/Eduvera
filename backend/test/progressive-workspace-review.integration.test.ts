import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { expect, it, vi } from 'vitest';
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, admitAssistantPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy,
} from '../src/agent/assistant-execution-policy.js';
import { stableHash } from '../src/agent/gateway.js';
import { UI_CAPABILITY_PROTOCOL_HEADER, uiCapabilityScope, uiCapabilitySourceOf, type UiCapabilitySnapshot } from '../src/agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal, type WorkspaceCampusReview } from '../src/agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER, type WorkspaceUiCommand } from '../src/agent/workspace-ui-tools.js';
import { AuditService } from '../src/common/audit.service.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { InstitutionOnboardingController } from '../src/institution-onboarding/institution-onboarding.controller.js';
import { InstitutionOnboardingService, type CampusWorkspaceReviewAdmission } from '../src/institution-onboarding/institution-onboarding.service.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
if (enabled) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

it.skipIf(!enabled)('consumes the exact reviewed campus request inside provisioning and reconciles only the owning receipt', async () => {
  const db = new DatabaseService();
  try {
    const { owner, guardian, schoolId, core } = await createClassPracticeFixture(db);
    const provisioner = new ProgressiveWorkspaceProvisioner(core);
    const onboarding = new InstitutionOnboardingService(db, new AuditService(db), provisioner, core);
    const request = {} as AuthenticatedRequest;
    const simulation = { executionEnvironmentView: { mode: 'simulation' } } as AuthenticatedRequest;
    const expected = { request_id: randomUUID(), name: 'Reviewed account campus' };
    const baseline = await onboarding.workspaceCapacity(owner, request);
    const consume = vi.fn<CampusWorkspaceReviewAdmission['consume']>(async (tx, candidate) => {
      expect(tx.isTransaction).toBe(true);
      expect(candidate).toEqual({ ...expected, actor_user_id: owner.id, active_school_id: schoolId });
      await tx.updateTable('users').set({ first_name: 'Transient review marker' }).where('id', '=', owner.id).execute();
      throw new ForbiddenException('The exact workspace review was revoked.');
    });

    await expect(onboarding.createWorkspace(owner, { ...expected, name: 'Different campus' }, request, { expected, consume }))
      .rejects.toThrow('changed after review');
    await expect(onboarding.createWorkspace(owner, { ...expected, request_id: randomUUID() }, request, { expected, consume }))
      .rejects.toThrow('changed after review');
    await expect(onboarding.createWorkspace(owner, expected, simulation, { expected, consume })).rejects.toThrow('continues in Live');
    expect(consume).not.toHaveBeenCalled();
    await expect(onboarding.createWorkspace(owner, expected, request, { expected, consume })).rejects.toThrow('review was revoked');
    expect(await db.selectFrom('users').select('first_name').where('id', '=', owner.id).executeTakeFirstOrThrow())
      .toEqual({ first_name: owner.first_name });
    expect(await onboarding.workspaceCapacity(owner, request)).toEqual(baseline);
    expect(await onboarding.reviewedCampusWorkspaceReceipt(owner, expected, request)).toBeUndefined();

    const admitted: CampusWorkspaceReviewAdmission['consume'] = (tx, candidate, provision) => {
      expect(tx.isTransaction).toBe(true);
      expect(candidate).toEqual({ ...expected, actor_user_id: owner.id, active_school_id: schoolId });
      return provision({ expectedCapacity:baseline,assertCurrent:() => Promise.resolve() });
    };
    const created = await onboarding.createWorkspace(owner, expected, request, { expected, consume: admitted });
    const retry = await onboarding.createWorkspace(owner, expected, request);
    expect(created).toEqual(retry);
    expect(await onboarding.workspaceCapacity(owner, request)).toEqual({ ...baseline, count: baseline.count + 1 });
    const provisioned = await sql<{ name: string; audit_count: number }>`SELECT school.name,
      (SELECT count(*)::int FROM progressive_onboarding_audits WHERE workspace_id=workspace.id AND action='workspace_provisioned') AS audit_count
      FROM progressive_onboarding_workspaces workspace JOIN schools school ON school.id=workspace.school_id
      WHERE workspace.school_id=${created.school_id}::uuid`.execute(db);
    expect(provisioned.rows).toEqual([{ name: expected.name, audit_count: 1 }]);

    await db.updateTable('schools').set({ name: 'Renamed campus' }).where('id', '=', created.school_id).execute();
    await expect(onboarding.createWorkspace(owner, expected, request, { expected, consume })).rejects.toThrow('review was revoked');
    expect(await onboarding.reviewedCampusWorkspaceReceipt(owner, expected, request)).toEqual(created);
    expect(await onboarding.reviewedCampusWorkspaceReceipt(guardian, expected, request)).toBeUndefined();
    await expect(onboarding.reviewedCampusWorkspaceReceipt(owner, { ...expected, name: 'Renamed campus' }, request))
      .rejects.toThrow('different name');
    await expect(onboarding.reviewedCampusWorkspaceReceipt(owner, expected, simulation)).rejects.toThrow('continues in Live');
    expect(await onboarding.createWorkspace(owner, expected, request)).toEqual(created);
    expect(await onboarding.workspaceCapacity(owner, request)).toEqual({ ...baseline, count: baseline.count + 1 });
  } finally {
    await db.destroy();
  }
});

async function admittedReview(db: DatabaseService, portal: 'principal' | 'parent' = 'principal') {
  const f = await createClassPracticeFixture(db);
  const actor = portal === 'parent' ? f.guardian : f.owner;
  const childId = portal === 'parent' ? f.learner.id : null;
  const provisioner = new ProgressiveWorkspaceProvisioner(f.core);
  const onboarding = new InstitutionOnboardingService(db, new AuditService(db), provisioner, f.core, f.core, f.school);
  const controller = new InstitutionOnboardingController(onboarding);
  const threadId = randomUUID(), rootId = randomUUID(), sessionHash = randomUUID(), binding = randomUUID();
  const origin = 'https://fixture.example.test';
  await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
  const now = new Date();
  await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: actor.id, csrf_token: randomUUID(),
    active_school_id: f.schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
  await sql`INSERT INTO agent_threads(id,owner_id,school_id,student_id,portal)
    VALUES(${threadId}::uuid,${actor.id}::uuid,${f.schoolId}::uuid,${childId}::uuid,${portal})`.execute(db);
  const scope = { threadId, actorId: actor.id, institutionId: f.schoolId, childId, sessionHash, namespaceId: `live:${f.schoolId}`, origin };
  const client = { presentation:'compact',client_id:randomUUID(),view_session:randomUUID(),generation:1 };
  const mode = await changeAssistantPolicy(db, scope, { ...client, mode:'interactive',expected_revision:0,request_id:randomUUID() });
  const policy = { version:mode.version, context_id:mode.context_id, revision:mode.revision, client_id:mode.client_id,
    view_session:mode.view_session!,generation:mode.generation, grant_id:mode.grant!.id };
  const uiPolicy = { contextId:mode.context_id, revision:mode.revision, grant:mode.grant!.id };
  const journal = new WorkspaceUiJournal(db);
  const reference = { rootId, binding: stableHash([sessionHash, binding]) };
  const record = async (tx: Transaction<Database>, id: string) => {
    const admission = await admitAssistantPolicy(tx, scope, policy);
    await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
      VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Synthetic exact campus review','running','mock','mock')`.execute(tx);
    await bindAssistantRunPolicy(tx, id, admission);
  };
  await db.transaction().execute(async tx => {
    await record(tx, rootId);
    await journal.start(tx, rootId, reference.binding, sessionHash, { policy:uiPolicy,reviewRequests:'1' });
  });
  const admit = (tx: Transaction<Database>, runId: string, effect = false) =>
    assertAssistantRunPolicy(tx, runId, effect ? 'workspace_effect' : 'workspace_control', { lock:true,scope,reference:policy });
  const feature = 'account.campuses', href = '/more/account/campuses';
  const definition = { id:'campus-workspaces',revision:1,variant:'workspace-and-unsent-campus' };
  const owner = { definition,instance:randomUUID(),scope:uiCapabilityScope(uiPolicy),registrationEpoch:1 };
  const target = { definition, calendarDay:false,ownerChange:false };
  const snapshot = (values: UiCapabilitySnapshot['values'] = {}): UiCapabilitySnapshot => ({
    id:randomUUID(),revision:randomUUID(),owner,observedAt:new Date().toISOString(),readiness:'ready',values,
  });
  async function next(runId: string, command: WorkspaceUiCommand, before: UiCapabilitySnapshot, after: UiCapabilitySnapshot, compare = false) {
    const proofTarget = { ...target, ...(compare ? { compareControl:'campus-name' } : {}) };
    expect(await journal.issue(reference, runId, command, [], tx => admit(tx, runId), proofTarget)).toBe(true);
    const source = uiCapabilitySourceOf(before);
    await journal.claim(reference, runId, command.id, tx => admit(tx, runId), source);
    const packet = (await journal.entry(reference, runId, command.id)).packet!;
    const workspace = { feature,href,title:'Your campuses',controls:[],revision:after.revision };
    const result = await journal.accept(reference, runId, { id:command.id,status:'applied',observation:workspace }, true,
      async (tx, id) => { await record(tx,id); return true; }, async tx => !!await admit(tx, runId), {
        requireClaim:true,capability:{ root_id:rootId,workspace,receipt:{
          version:'2',threadId,runId,step:packet.step,callId:command.id,action:packet.action,inputHash:packet.inputHash,
          policy:uiPolicy,source,after,status:'verified',execution:'finished',verification:'passed',
        } },
      });
    expect(result.next).toBeDefined();
    return result.next!;
  }
  const ready = snapshot();
  const draftRun = await next(rootId, { id:randomUUID(),kind:'inspect',feature }, snapshot(), ready);
  const input = { request_id:randomUUID(),name:'Reviewed exact campus fixture' };
  const draft = snapshot({ 'campus-name':{kind:'matches_requested_value',matches:true} });
  const reviewRun = await next(draftRun, { id:randomUUID(),kind:'act',feature,controlId:'campus-name',value:input.name,
    observationRevision:ready.revision }, ready, draft, true);
  const authorityRequest = { authUser:actor, sessionHash, host:'fixture.example.test', protocol:'https',
    headers:{ [WORKSPACE_UI_BINDING_HEADER]:binding, [UI_CAPABILITY_PROTOCOL_HEADER]:'2',
      [ASSISTANT_EXECUTION_POLICY_HEADER]:JSON.stringify(policy) },
  } as unknown as AuthenticatedRequest;
  const capacity = await onboarding.workspaceCapacity(actor, authorityRequest);
  const basisId = (await sql<{ id: string }>`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
    VALUES(${reviewRun}::uuid,'campus_workspace_capacity','read','{}'::jsonb,${JSON.stringify(capacity)}::jsonb,${stableHash(capacity)})
    RETURNING id`.execute(db)).rows[0]!.id;
  const review: WorkspaceCampusReview = {
    scope:{thread_id:threadId,actor_user_id:actor.id,school_id:f.schoolId,student_id:childId},
    input,basisStepId:basisId,expectedCapacity:capacity,
  };
  const command = { id:randomUUID(),kind:'act',feature,controlId:'review-create-campus',observationRevision:draft.revision } satisfies WorkspaceUiCommand;
  expect(await journal.issue(reference, reviewRun, command, [], tx => admit(tx, reviewRun, true), target, undefined, review)).toBe(true);
  const reviewSource = uiCapabilitySourceOf(draft);
  await journal.claim(reference, reviewRun, command.id, tx => admit(tx, reviewRun, true), reviewSource);
  const packet = (await journal.entry(reference, reviewRun, command.id)).packet!;
  const body = { ...input, workspace_review:{thread_id:threadId,run_id:reviewRun,root_id:rootId,call_id:command.id} };
  const confirm = (nextBody: unknown = body, request: AuthenticatedRequest = authorityRequest) => controller.createWorkspace({ ...request, body:nextBody });
  await expect(confirm()).rejects.toThrow('confirmation step');
  const accepted = await journal.accept(reference, reviewRun, { id:command.id,status:'blocked' }, false,
    () => Promise.resolve(false), async tx => !!await admit(tx, reviewRun, true), { requireClaim:true,capability:{ root_id:rootId,receipt:{
      version:'2',threadId,runId:reviewRun,step:packet.step,callId:command.id,action:packet.action,inputHash:packet.inputHash,
      policy:uiPolicy,source:reviewSource,status:'awaiting_input',execution:'not_started',verification:'inconclusive',
    } } });
  expect(accepted).toMatchObject({ reviewStaged:true });
  const count = async () => (await onboarding.workspaceCapacity(actor, authorityRequest)).count;
  const readOnly = () => changeAssistantPolicy(db, scope, { ...client, mode:'read_only',expected_revision:mode.revision,
    generation:2,request_id:randomUUID() }, tx => journal.revokeThread(tx, threadId));
  return { ...f,actor,controller,input,body,authorityRequest,reviewRun,confirm,readOnly,count,capacity };
}

it.skipIf(!enabled)('admits the exact owning confirmation once and recovers its receipt after revocation', async () => {
  const db = new DatabaseService();
  try {
    const f = await admittedReview(db);
    await expect(f.confirm(f.input)).rejects.toThrow('current campus review');
    await expect(f.confirm({ ...f.body,name:'Changed name' })).rejects.toThrow('exact campus review');
    await expect(f.confirm(f.body, { ...f.authorityRequest,host:'other.fixture.example.test' })).rejects.toThrow('different Assistant session');
    await expect(f.confirm(f.body, { ...f.authorityRequest,headers:{ ...f.authorityRequest.headers,[WORKSPACE_UI_BINDING_HEADER]:randomUUID() } }))
      .rejects.toThrow('session could not be found');
    const rehearsal = { ...f.authorityRequest,executionEnvironmentView:{ mode:'simulation' } } as AuthenticatedRequest;
    await expect(f.confirm(f.body, rehearsal)).rejects.toThrow('continues in Live');
    expect(await f.count()).toBe(f.capacity.count);
    const [first, retry] = await Promise.all([f.confirm(), f.confirm()]);
    expect(first).toEqual(retry);
    expect(await f.count()).toBe(f.capacity.count + 1);
    expect((await sql<{ status: string; school_id: string }>`SELECT status, receipt->'result'->>'school_id' AS school_id
      FROM agent_actions WHERE id=${f.input.request_id}::uuid`.execute(db)).rows[0]).toEqual({status:'succeeded',school_id:first.school_id});
    await f.readOnly();
    expect(await f.confirm()).toEqual(first);
    expect(await f.count()).toBe(f.capacity.count + 1);
  } finally { await db.destroy(); }
});

it.skipIf(!enabled)('rechecks capacity before provisioning and forbids confirmation after Read-only revokes the review', async () => {
  const db = new DatabaseService();
  try {
    const f = await admittedReview(db);
    await f.confirm({request_id:randomUUID(),name:'Ordinary second campus'});
    await expect(f.confirm()).rejects.toThrow('available campus workspaces changed');
    expect(await f.count()).toBe(f.capacity.count + 1);
    await f.readOnly();
    await expect(f.confirm()).rejects.toThrow();
    expect(await f.count()).toBe(f.capacity.count + 1);
  } finally { await db.destroy(); }
});

it.skipIf(!enabled)('retains the parent review binding and rechecks the authorized learner at confirmation', async () => {
  const db = new DatabaseService();
  try {
    const f = await admittedReview(db, 'parent');
    await sql`DELETE FROM guardian_relationships WHERE student_id=${f.learner.id}::uuid
      AND guardian_id=(SELECT id FROM parents WHERE user_id=${f.actor.id}::uuid)`.execute(db);
    await expect(f.confirm()).rejects.toThrow('No accessible student');
    expect(await f.count()).toBe(f.capacity.count);
  } finally { await db.destroy(); }
});

it.skipIf(!enabled)('rejects an Interactive grant that expires while confirmation waits on provisioning', async () => {
  const db = new DatabaseService();
  try {
    const f = await admittedReview(db);
    let notifyLock: (pid: number) => void = () => {};
    const lockReady = new Promise<number>(resolve => { notifyLock = resolve; });
    let release: () => void = () => {};
    const released = new Promise<void>(resolve => { release = resolve; });
    const held = db.transaction().execute(async tx => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`progressive-workspace:${f.actor.id}`},0))`.execute(tx);
      const pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(tx)).rows[0]!.pid;
      notifyLock(pid);
      await released;
    });
    try {
      const pid = await lockReady;
      const outcome = f.confirm().then(result => ({ result }), error => ({ error }));
      await vi.waitFor(async () => {
        const blocked = (await sql`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
          AND ${pid}::int=ANY(pg_blocking_pids(pid))`.execute(db)).rows[0];
        expect(blocked).toBeDefined();
      });
      const { thread_id: threadId } = f.body.workspace_review;
      await sql`UPDATE agent_execution_policies SET grant_expires_at=clock_timestamp()-interval '1 second'
        WHERE thread_id=${threadId}::uuid`.execute(db);
      release();
      expect(await outcome).toMatchObject({ error:{ message:expect.stringContaining('visible session has changed') } });
      expect(await f.count()).toBe(f.capacity.count);
    } finally {
      release();
      await held;
    }
  } finally { await db.destroy(); }
});
