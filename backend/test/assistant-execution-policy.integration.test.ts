import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  admitAssistantPolicy, assertAssistantReplayPolicy, assertAssistantRunPolicy, bindAssistantRunPolicy, changeAssistantPolicy,
  readAssistantPolicy, type AssistantPolicyScope,
} from '../src/agent/assistant-execution-policy.js';
import type { AssistantExecutionPolicy, AssistantPolicyChange } from '../../packages/contracts/src/assistant-execution-policy-contract.js';
import { claimAgentEffectDispatch, stopAgentRunBeforeDispatch } from '../src/agent/agent-effect-dispatch.js';
import { AuthService } from '../src/auth/auth.service.js';
import { AuditService } from '../src/common/audit.service.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { RolesService } from '../src/roles/roles.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

function reference(policy: AssistantExecutionPolicy) {
  return {
    version: policy.version, context_id: policy.context_id, revision: policy.revision, client_id: policy.client_id,
    view_session: policy.view_session!, generation: policy.generation, ...(policy.grant ? { grant_id: policy.grant.id } : {}),
  };
}

function gate() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  return { ready, release };
}

describe.skipIf(!isolated)('Assistant execution policy with PostgreSQL', () => {
  let db: DatabaseService;
  beforeAll(() => { db = new DatabaseService(); });
  afterAll(async () => { await db?.destroy(); });

  async function fixture() {
    const { owner, schoolId, core } = await createClassPracticeFixture(db);
    const auth = new AuthService(db, new AuditService(db), new RolesService(db), new ProgressiveWorkspaceProvisioner(core));
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', owner.id).execute();
    const threadId = randomUUID(), firstSession = randomUUID(), client_id = randomUUID(), view_session = randomUUID();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal) VALUES(${threadId}::uuid,${owner.id}::uuid,${schoolId}::uuid,'principal')`.execute(db);
    const session = async (token_hash: string) => {
      const now = new Date();
      await db.insertInto('auth_sessions').values({ token_hash, user_id:owner.id, csrf_token:randomUUID(), active_school_id:schoolId,
        created_at:now, last_seen_at:now, expires_at:new Date(now.getTime()+60_000), ip_hash:null }).execute();
    };
    await session(firstSession);
    const scope: AssistantPolicyScope = { threadId, actorId:owner.id, institutionId:schoolId, childId:null,
      namespaceId:`live:${schoolId}`, sessionHash:firstSession, origin:'https://thatcampus.invalid' };
    const patch = (mode: AssistantPolicyChange['mode'], revision: number, more: Partial<AssistantPolicyChange> = {}): AssistantPolicyChange =>
      ({ expected_revision:revision, mode, presentation:'compact', client_id, view_session, generation:1, request_id:randomUUID(), ...more });
    const admit = (policy?: AssistantExecutionPolicy) => db.transaction().execute(async tx => {
      const admitted = await admitAssistantPolicy(tx, scope, policy ? reference(policy) : undefined);
      const id = randomUUID();
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Synthetic policy verification','completed','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx, id, admitted);
      return { id, admitted };
    });
    return { scope, client_id, view_session, patch, admit, session, firstSession, owner, auth };
  }

  it('defaults to API-only Chat and issues a new exact grant only after explicit mini selection', async () => {
    const f = await fixture();
    const initial = await readAssistantPolicy(db, f.scope, f.client_id);
    expect(initial).toMatchObject({ mode:'chat', route:'api', revision:0, view_session:null, grant:null });
    const legacy = await f.admit();
    await expect(assertAssistantRunPolicy(db,legacy.id,'workspace_control')).rejects.toThrow('Interactive');
    await expect(changeAssistantPolicy(db,f.scope,f.patch('interactive',0,{presentation:'split'}))).rejects.toThrow('mini Assistant');
    const select = f.patch('interactive',0);
    const active = await changeAssistantPolicy(db,f.scope,select);
    expect(active).toMatchObject({ mode:'interactive', route:'workspace', revision:1, view_session:f.view_session, grant:{id:expect.any(String)} });
    expect(await changeAssistantPolicy(db,f.scope,select)).toEqual(active);
    await expect(changeAssistantPolicy(db,f.scope,{...select,mode:'read_only'})).rejects.toThrow('already changed');
    const run = await f.admit(active);
    await expect(assertAssistantRunPolicy(db,run.id,'workspace_control',{scope:f.scope,reference:reference(active)})).resolves.toEqual(run.admitted);
    await expect(assertAssistantRunPolicy(db,run.id,'dispatch_effect')).rejects.toThrow('visible app control');
    for (const change of [{client_id:randomUUID()},{view_session:randomUUID()},{generation:2},{grant_id:randomUUID()}]) {
      await expect(db.transaction().execute(tx=>admitAssistantPolicy(tx,f.scope,{...reference(active),...change}))).rejects.toThrow('has changed');
    }
    await expect(db.transaction().execute(tx=>admitAssistantPolicy(tx,{...f.scope,origin:'https://wrong.invalid'},reference(active))))
      .rejects.toThrow('has changed');
  });

  it('keeps Read-only authoritative for an unnegotiated caller and invalidates prior executable reviews', async () => {
    const f = await fixture();
    const chat = await changeAssistantPolicy(db,f.scope,f.patch('chat',0));
    const run = await f.admit(chat);
    const readOnly = await changeAssistantPolicy(db,f.scope,f.patch('read_only',1));
    expect(readOnly).toMatchObject({mode:'read_only',route:'api',effect_ceiling:'observe',revision:2});
    await expect(f.admit()).rejects.toThrow('current Assistant mode reference');
    await expect(assertAssistantRunPolicy(db,run.id,'dispatch_effect')).rejects.toThrow('has changed');
    await expect(assertAssistantRunPolicy(db,run.id,'reconcile',{scope:f.scope})).resolves.toEqual(run.admitted);
    const next = await f.admit(readOnly);
    await expect(assertAssistantRunPolicy(db,next.id,'observe')).resolves.toEqual(next.admitted);
    for (const operation of ['unverified_observation','manage_memory','workspace_control','prepare_effect','dispatch_effect'] as const) {
      await expect(assertAssistantRunPolicy(db,next.id,operation)).rejects.toThrow('Read-only');
    }
    await expect(db.transaction().execute(tx=>assertAssistantReplayPolicy(tx,run.id,next.admitted))).rejects.toThrow('message key');
  });

  it('does not transfer a grant across sign-in, owner scope, or expiry', async () => {
    const f = await fixture();
    const active = await changeAssistantPolicy(db,f.scope,f.patch('interactive',0));
    const run = await f.admit(active);
    const sessionHash = randomUUID();
    await f.session(sessionHash);
    const replacement = { ...f.scope, sessionHash };
    expect(await readAssistantPolicy(db,replacement,f.client_id)).toMatchObject({ revision:1, mode:'interactive', view_session:null, grant:null });
    await expect(db.transaction().execute(tx=>admitAssistantPolicy(tx,replacement,reference(active)))).rejects.toThrow('has changed');
    await expect(readAssistantPolicy(db,{...f.scope,namespaceId:'scenario:example'},f.client_id)).rejects.toThrow('Live only');
    await expect(readAssistantPolicy(db,{...f.scope,childId:randomUUID()},f.client_id)).rejects.toThrow('unavailable in this Assistant scope');
    await db.updateTable('agent_execution_policies').set({ grant_expires_at: new Date(0) }).where('thread_id','=',f.scope.threadId).execute();
    await expect(assertAssistantRunPolicy(db,run.id,'workspace_control')).rejects.toThrow('has changed');
    const fresh = await changeAssistantPolicy(db,f.scope,f.patch('interactive',1,{generation:2}));
    const next = await f.admit(fresh);
    await db.deleteFrom('auth_sessions').where('token_hash','=',f.firstSession).execute();
    await expect(assertAssistantRunPolicy(db,next.id,'workspace_control')).rejects.toThrow('session or campus has changed');
  });

  it('negotiates Read-only for a relationship-selected Live child with no active campus', async () => {
    const f = await createClassPracticeFixture(db);
    const guardian = { ...f.guardian, active_school_id: null };
    const child = await f.school.studentForUser(guardian, f.learner.id);
    await expect(f.school.studentForUser(guardian, f.secondLearner.id)).rejects.toThrow();
    await db.updateTable('users').set({ pro_features_enabled:true }).where('id','=',guardian.id).execute();
    const threadId = randomUUID(), sessionHash = randomUUID(), client_id = randomUUID(), view_session = randomUUID();
    const now = new Date();
    await db.insertInto('auth_sessions').values({ token_hash:sessionHash, user_id:guardian.id, csrf_token:randomUUID(), active_school_id:null,
      created_at:now, last_seen_at:now, expires_at:new Date(now.getTime()+60_000), ip_hash:null }).execute();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal,student_id)
      VALUES(${threadId}::uuid,${guardian.id}::uuid,${child.school_id}::uuid,'parent',${child.id}::uuid)`.execute(db);
    const scope: AssistantPolicyScope = { threadId, actorId:guardian.id, institutionId:child.school_id, childId:child.id,
      namespaceId:'live:global', sessionHash, origin:'https://thatcampus.invalid' };
    const legacy = await db.transaction().execute(tx => admitAssistantPolicy(tx,scope));
    expect(legacy.policy).toMatchObject({ mode:'chat', route:'api', grant:null });
    expect(await readAssistantPolicy(db,scope,client_id)).toMatchObject({ mode:'chat', revision:0 });
    const patch = (expected_revision: number): AssistantPolicyChange => ({ expected_revision, mode:'read_only', presentation:'split',
      client_id, view_session, generation:1, request_id:randomUUID() });
    const readOnly = await changeAssistantPolicy(db,scope,patch(0));
    const runId = randomUUID();
    const admitted = await db.transaction().execute(async tx => {
      const admission = await admitAssistantPolicy(tx,scope,reference(readOnly));
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
        VALUES(${runId}::uuid,${threadId}::uuid,${runId}::uuid,'Read the selected child','completed','mock','mock')`.execute(tx);
      await bindAssistantRunPolicy(tx,runId,admission);
      return admission;
    });
    await expect(assertAssistantRunPolicy(db,runId,'observe',{scope,reference:reference(readOnly)})).resolves.toEqual(admitted);
    await expect(assertAssistantRunPolicy(db,runId,'dispatch_effect')).rejects.toThrow('Read-only');
    await expect(readAssistantPolicy(db,{...scope,childId:f.secondLearner.id},client_id)).rejects.toThrow('unavailable in this Assistant scope');
    await expect(readAssistantPolicy(db,{...scope,childId:null},client_id)).rejects.toThrow('Live only');

    await db.updateTable('auth_sessions').set({ active_school_id:child.school_id }).where('token_hash','=',sessionHash).execute();
    await expect(assertAssistantRunPolicy(db,runId,'observe')).rejects.toThrow('session or campus has changed');
    const campusScope = { ...scope, namespaceId:`live:${child.school_id}` };
    expect(await readAssistantPolicy(db,campusScope,client_id)).toMatchObject({ mode:'read_only', revision:1, view_session:null });
    const rebound = await changeAssistantPolicy(db,campusScope,patch(1));
    expect((await db.transaction().execute(tx => admitAssistantPolicy(tx,campusScope,reference(rebound)))).policy)
      .toMatchObject({ mode:'read_only', route:'api', revision:2 });
  });

  it('carries Read-only across threads and keeps an old Chat admission revoked when the preference later clears', async () => {
    const f = await fixture();
    const original = await f.admit();
    const otherThreadId = randomUUID();
    const otherScope = { ...f.scope, threadId: otherThreadId };
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal)
      VALUES(${otherThreadId}::uuid,${f.scope.actorId}::uuid,${f.scope.institutionId}::uuid,'principal')`.execute(db);
    const readOnly = await changeAssistantPolicy(db, f.scope, f.patch('read_only', 0));
    expect(readOnly.mode).toBe('read_only');
    await expect(db.transaction().execute(tx => admitAssistantPolicy(tx, otherScope))).rejects.toThrow('current Assistant mode reference');
    const freshThread = await readAssistantPolicy(db, otherScope, f.client_id);
    expect(freshThread).toMatchObject({ mode:'read_only', view_session:null, route:'api' });
    await changeAssistantPolicy(db, otherScope, f.patch('chat', freshThread.revision));
    await expect(assertAssistantRunPolicy(db, original.id, 'dispatch_effect')).rejects.toThrow('mode preference has changed');
    expect(await readAssistantPolicy(db, f.scope, f.client_id)).toMatchObject({ mode:'chat', view_session:null, grant:null });
  });

  it('permanently retires the originating grant after an actual campus round trip or Pro disable', async () => {
    const f = await fixture();
    const active = await changeAssistantPolicy(db, f.scope, f.patch('interactive', 0));
    const second = await createClassPracticeFixture(db);
    await db.insertInto('school_memberships').values({
      user_id:f.scope.actorId, school_id:second.schoolId, role:'admin',
    }).execute();
    await f.auth.selectSchool(f.owner, f.firstSession, { school_id:second.schoolId });
    await f.auth.selectSchool(f.owner, f.firstSession, { school_id:f.scope.institutionId });
    const afterSwitch = await readAssistantPolicy(db, f.scope, f.client_id);
    expect(afterSwitch).toMatchObject({ mode:'chat', revision:2, grant:null, view_session:null });
    await expect(f.admit(active)).rejects.toThrow('has changed');

    const newest = await changeAssistantPolicy(db, f.scope, f.patch('interactive', afterSwitch.revision));
    const request = { ip:'127.0.0.1', requestId:randomUUID() } as AuthenticatedRequest;
    await f.auth.setProFeatures(f.owner, {enabled:false}, request);
    await f.auth.setProFeatures(f.owner, {enabled:true}, request);
    expect(await readAssistantPolicy(db, f.scope, f.client_id)).toMatchObject({ mode:'chat', revision:4, grant:null, view_session:null });
    await expect(f.admit(newest)).rejects.toThrow('has changed');
  });

  it('preserves a dispatch claim that won the same boundary before Read-only took effect', async () => {
    const f = await fixture();
    const chat = await changeAssistantPolicy(db,f.scope,f.patch('chat',0));
    const run = await f.admit(chat);
    const actionId=randomUUID(), basisId=randomUUID();
    await sql`UPDATE agent_runs SET status='confirmation' WHERE id=${run.id}::uuid`.execute(db);
    await sql`INSERT INTO agent_tool_steps(id,run_id,capability,kind,input,result)
      VALUES(${basisId}::uuid,${run.id}::uuid,'synthetic-authorized-source','read','{}','{}')`.execute(db);
    await sql`INSERT INTO agent_actions(id,run_id,capability,input,basis_step_id,status)
      VALUES(${actionId}::uuid,${run.id}::uuid,'synthetic-reviewed-action','{}',${basisId}::uuid,'executing')`.execute(db);

    const admitted=gate(), release=gate();
    const dispatch=claimAgentEffectDispatch(db,{
      runId:run.id,actionId,userId:f.scope.actorId,runStatus:'confirmation',
      admit:async tx=>{
        await assertAssistantRunPolicy(tx,run.id,'dispatch_effect',{lock:true});
        admitted.release();
        await release.ready;
      },
    });
    await admitted.ready;
    const downgrade=changeAssistantPolicy(db,f.scope,f.patch('read_only',1), async tx => {
      expect(await stopAgentRunBeforeDispatch(tx,f.scope.threadId,run.id,'Stopped')).toEqual({
        cancelled:false,outcome:'dispatch_committed',action_status:'executing',
      });
    });
    release.release();
    await expect(dispatch).resolves.toBe(true);
    await expect(downgrade).resolves.toMatchObject({mode:'read_only'});
    await expect(assertAssistantRunPolicy(db,run.id,'dispatch_effect')).rejects.toThrow('has changed');
    expect(await assertAssistantRunPolicy(db,run.id,'reconcile')).toEqual(run.admitted);
  });

  it('serializes a mode transition against final dispatch admission without erasing history', async () => {
    const f = await fixture();
    const chat = await changeAssistantPolicy(db,f.scope,f.patch('chat',0));
    const run = await f.admit(chat);
    const changed = gate(), release = gate();
    const downgrade = changeAssistantPolicy(db,f.scope,f.patch('read_only',1),async () => {
      changed.release();
      await release.ready;
    });
    await changed.ready;
    const dispatch = db.transaction().execute(tx=>assertAssistantRunPolicy(tx,run.id,'dispatch_effect',{lock:true}));
    const outcome = expect(dispatch).rejects.toThrow('has changed');
    release.release();
    await downgrade;
    await outcome;
    expect(await assertAssistantRunPolicy(db,run.id,'reconcile')).toEqual(run.admitted);
  });
});
