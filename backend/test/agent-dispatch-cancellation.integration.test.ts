import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as AgentProviders from '../src/agent/providers.js';
import { AuthService } from '../src/auth/auth.service.js';
import { AuditService } from '../src/common/audit.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const {complete} = vi.hoisted(() => ({complete:vi.fn()}));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof AgentProviders>(),
  createAgentModel:() => ({provider:'ollama',model:'isolated-dispatch-test',complete}),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED==='true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const request = (authUser: AuthUser, body: unknown = {}) => ({
  authUser,body,requestId:randomUUID(),ip:'127.0.0.1',headers:{},cookies:{},
}) as AuthenticatedRequest;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {resolve=done;});
  return {promise,resolve};
}

describe.skipIf(!isolated)('Assistant Stop and durable application dispatch', () => {
  let db: DatabaseService;
  beforeAll(() => {
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','isolated-dispatch-test');
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function fixture(action: 'complete_homework' | 'acknowledge_diary', pause: 'validation' | 'dispatch') {
    const fixture=await createClassPracticeFixture(db);
    const user=fixture.learner.actor;
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',user.id).execute();
    const record=randomUUID(), boundary=deferred(), release=deferred();
    let reads=0;
    const writes:string[]=[];
    const dispatch:AgentGateway['dispatch'] = async (capability,_input,_scope,_credentials,actionId) => {
      if(capability.name==='diary') {
        if (++reads===2 && pause==='validation') { boundary.resolve(); await release.promise; }
        return {results:[{id:record,item_type:'homework',title:'Synthetic work',completed:false}]};
      }
      if (capability.name!==action || !actionId) throw new Error('Unexpected fixture application operation');
      writes.push(actionId);
      if (pause==='dispatch') { boundary.resolve(); await release.promise; }
      return {completed:true};
    };
    const memory=new AgentMemoryService(db);
    const roles=new RolesService(db);
    const auth=new AuthService(db,new AuditService(db),roles,new ProgressiveWorkspaceProvisioner(fixture.core));
    const worker=new AgentService(db,roles,fixture.school,{dispatch} as AgentGateway,memory);
    // Stop deliberately reaches a different service instance with no local
    // AbortController for this run. Storage owns the cancellation decision.
    const client=new AgentService(db,roles,fixture.school,{dispatch} as AgentGateway,memory);
    complete.mockReset().mockResolvedValueOnce({text:'',calls:[{id:'read',name:'diary',arguments:{}}]})
      .mockResolvedValueOnce({text:'',calls:[{id:'write',name:action,arguments:{record_id:record}}]});
    const {id:thread}=await worker.create(request(user,{portal:'student'}));
    const runWorker=vi.spyOn(worker as unknown as {run(...args:unknown[]):Promise<void>},'run');
    const {run_id:run}=await worker.send(request(user,{question:'Handle my homework request.',client_id:randomUUID()}),thread);
    const read=async () => (await sql<{status:string;answer:string; action_status:string;action_id:string;dispatch_claimed_at:Date|null}>`
      SELECT run.status,run.answer,action.status AS action_status,action.id AS action_id,action.dispatch_claimed_at
      FROM agent_runs run LEFT JOIN agent_actions action ON action.run_id=run.id WHERE run.id=${run}::uuid`.execute(db)).rows[0]!;
    const cancel=()=>client.cancel(request(user),thread,run);
    const decide=(actionId:string)=>worker.decide(request(user,{decision:'confirm'}),thread,actionId);
    const disablePro=()=>auth.setProFeatures(user,{enabled:false},request(user));
    const recover=async (actionId:string)=>{
      await sql`UPDATE agent_actions SET dispatch_claimed_at=now()-interval '13 minutes' WHERE id=${actionId}::uuid`.execute(db);
      return client.detail(request(user),thread);
    };
    const done=()=>runWorker.mock.results[0]?.value as Promise<void>;
    return {boundary,release,writes,read,cancel,decide,disablePro,recover,done,close:async()=>{release.resolve();await done();await worker.onModuleDestroy();await client.onModuleDestroy();}};
  }

  it('prevents a monitored application write after Stop wins during fresh validation', async () => {
    const f=await fixture('complete_homework','validation');
    try {
      await f.boundary.promise;
      expect(await f.read()).toMatchObject({status:'running',action_status:'executing',dispatch_claimed_at:null});
      expect(await f.cancel()).toEqual({cancelled:true,outcome:'prevented'});
      expect(await f.cancel()).toEqual({cancelled:true,outcome:'prevented'});
      f.release.resolve();
      await f.done();
      expect(f.writes).toEqual([]);
      expect(await f.read()).toMatchObject({status:'cancelled',action_status:'rejected',dispatch_claimed_at:null});
    } finally {await f.close();}
  });

  it('reports in-flight and committed outcomes without redispatching when Stop arrives after dispatch', async () => {
    const f=await fixture('complete_homework','dispatch');
    try {
      await f.boundary.promise;
      const current=await f.read();
      expect(current).toMatchObject({status:'running',action_status:'executing',dispatch_claimed_at:expect.any(Date)});
      expect(await f.cancel()).toEqual({cancelled:false,outcome:'dispatch_committed',action_status:'executing'});
      f.release.resolve();
      await f.done();
      expect(await f.read()).toMatchObject({status:'completed',action_status:'succeeded'});
      expect(await f.cancel()).toEqual({cancelled:false,outcome:'settled',action_status:'succeeded'});
      expect(f.writes).toEqual([current.action_id]);
    } finally {await f.close();}
  });

  it('prevents confirmed writes that are still validating and returns the persisted rejection', async () => {
    const f=await fixture('acknowledge_diary','validation');
    try {
      await f.done();
      const preview=await f.read();
      expect(preview).toMatchObject({status:'confirmation',action_status:'pending'});
      const confirming=f.decide(preview.action_id);
      await f.boundary.promise;
      expect(await f.cancel()).toEqual({cancelled:true,outcome:'prevented'});
      f.release.resolve();
      await expect(confirming).resolves.toMatchObject({status:'rejected'});
      expect(await f.decide(preview.action_id)).toMatchObject({status:'rejected'});
      expect(f.writes).toEqual([]);
      expect(await f.read()).toMatchObject({status:'cancelled',action_status:'rejected',dispatch_claimed_at:null});
    } finally {await f.close();}
  });

  it('surfaces an unresolved dispatch as uncertain and accepts its late application receipt once', async () => {
    const f=await fixture('complete_homework','dispatch');
    try {
      await f.boundary.promise;
      const action=await f.read();
      await expect(f.recover(action.action_id)).resolves.toMatchObject({runs:[{status:'completed',action:{status:'uncertain'}}]});
      expect(await f.cancel()).toEqual({cancelled:false,outcome:'settled',action_status:'uncertain'});
      f.release.resolve();
      await f.done();
      expect(await f.read()).toMatchObject({status:'completed',action_status:'succeeded'});
      expect(f.writes).toEqual([action.action_id]);
    } finally {await f.close();}
  });

  it.each(['validation','dispatch'] as const)('uses the same boundary when Pro is disabled during %s', async pause => {
    const f=await fixture('complete_homework',pause);
    try {
      await f.boundary.promise;
      const action=await f.read();
      await expect(f.disablePro()).resolves.toMatchObject({enabled:false});
      f.release.resolve();
      await f.done();
      if (pause==='validation') {
        expect(await f.read()).toMatchObject({status:'cancelled',action_status:'rejected',dispatch_claimed_at:null});
        expect(f.writes).toEqual([]);
      } else {
        expect(await f.read()).toMatchObject({status:'completed',action_status:'succeeded'});
        expect(f.writes).toEqual([action.action_id]);
      }
    } finally {await f.close();}
  });
});
