import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql,type Transaction } from 'kysely';
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import {
 ASSISTANT_EXECUTION_POLICY_HEADER,admitAssistantPolicy,assertAssistantRunPolicy,bindAssistantRunPolicy,changeAssistantPolicy,
} from '../src/agent/assistant-execution-policy.js';
import { stableHash } from '../src/agent/gateway.js';
import {
 UI_CAPABILITY_PROTOCOL_HEADER,UI_REPAIR_REVIEW_HEADER,UI_REPORT_REVIEW_HEADER,uiCapabilityScope,uiCapabilitySourceOf,type UiCapabilitySnapshot,
} from '../src/agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal,type WorkspaceFacilitiesReportReview,type WorkspaceFacilitiesReportReviewInput } from '../src/agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER,type WorkspaceUiCommand } from '../src/agent/workspace-ui-tools.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { FacilitiesController } from '../src/facilities/facilities.controller.js';
import { createFacilitiesFixture } from './facilities.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
if(isolated)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)('Exact reviewed repair reports through the existing Facilities owner',()=>{
 let db:DatabaseService;
 beforeAll(()=>{db=new DatabaseService();});
 afterAll(async()=>{await db?.destroy();});

 async function readyCampus(){
  const f=await createFacilitiesFixture(db);
  const settings=await f.run(()=>f.facilities.saveSettings(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:0,
   handler_person_id:f.custodianPersonId,verifier_mode:'reporter'}));
  const updateSettings=()=>f.run(()=>f.facilities.saveSettings(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:settings.revision,
   handler_person_id:f.custodianPersonId,verifier_mode:'handler'}));
  const input:WorkspaceFacilitiesReportReviewInput={command_id:randomUUID(),expected_revision:0,expected_intake_revision:settings.revision,
   location_note:'Fictional west staircase',problem:'Fictional loose stair tread',space_id:null,holding_id:null,asset_impact:null,urgent:false};
  const count=()=>db.selectFrom('facilities_repairs').select('id').where('school_id','=',f.schoolId).execute();
  return {...f,input,settings,updateSettings,count};
 }

 async function preparedReview(){
  const f=await readyCampus(),actor=f.user,{schoolId,input,settings}=f;
  const journal=new WorkspaceUiJournal(db),controller=new FacilitiesController(f.facilities);
  const sessionHash=randomUUID(),clientBinding=randomUUID(),threadId=randomUUID(),rootId=randomUUID(),now=new Date();
  await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',actor.id).execute();
  await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:actor.id,csrf_token:randomUUID(),active_school_id:schoolId,
   created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+60_000),ip_hash:null}).execute();
  await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal)
   VALUES(${threadId}::uuid,${actor.id}::uuid,${schoolId}::uuid,'principal')`.execute(db);
  const scope={threadId,actorId:actor.id,institutionId:schoolId,childId:null,sessionHash,namespaceId:`live:${schoolId}`,origin:'https://fixture.example.test'};
  const client={presentation:'compact',client_id:randomUUID(),view_session:randomUUID(),generation:1};
  const mode=await changeAssistantPolicy(db,scope,{...client,mode:'interactive',expected_revision:0,request_id:randomUUID()});
  const policy={version:mode.version,context_id:mode.context_id,revision:mode.revision,client_id:mode.client_id,
   view_session:mode.view_session!,generation:mode.generation,grant_id:mode.grant!.id};
  const uiPolicy={contextId:mode.context_id,revision:mode.revision,grant:mode.grant!.id};
  const reference={rootId,binding:stableHash([sessionHash,clientBinding])};
  const admit=(tx:Transaction<Database>,id:string,effect=false)=>assertAssistantRunPolicy(tx,id,
   effect?'workspace_effect':'workspace_control',{lock:true,scope,reference:policy});
  const record=async(tx:Transaction<Database>,id:string)=>{
   const admission=await admitAssistantPolicy(tx,scope,policy);
   await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
    VALUES(${id}::uuid,${threadId}::uuid,${id}::uuid,'Synthetic repair report review','running','mock','mock')`.execute(tx);
   await bindAssistantRunPolicy(tx,id,admission);
  };
  await db.transaction().execute(async tx=>{
   await record(tx,rootId);
   await journal.start(tx,rootId,reference.binding,sessionHash,{policy:uiPolicy,reviewRequests:'4'});
  });

  const feature='facilities.repairs',href='/areas/facilities?action=report';
  const definition={id:'facilities-repairs',revision:1,variant:'repairs-and-unsent-report'};
  const target={definition,calendarDay:false,ownerChange:false};
  const owner={definition,instance:randomUUID(),scope:uiCapabilityScope(uiPolicy),registrationEpoch:1};
  const snapshot=(values:UiCapabilitySnapshot['values']={}):UiCapabilitySnapshot=>({id:randomUUID(),revision:randomUUID(),owner,
   observedAt:new Date().toISOString(),readiness:'ready',values});
  async function advance(id:string,command:WorkspaceUiCommand,previous:UiCapabilitySnapshot,compareControl?:string){
   expect(await journal.issue(reference,id,command,[],tx=>admit(tx,id),{...target,...(compareControl?{compareControl}:{})})).toBe(true);
   const source=uiCapabilitySourceOf(previous);
   await journal.claim(reference,id,command.id,tx=>admit(tx,id),source);
   const packet=(await journal.entry(reference,id,command.id)).packet!;
   const after=snapshot(compareControl?{[compareControl]:{kind:'matches_requested_value',matches:true}}:{});
   const observation={feature,href,title:'Repair report',controls:[],revision:after.revision};
   const next=await journal.accept(reference,id,{id:command.id,status:'applied',observation},true,
    async(tx,nextId)=>{await record(tx,nextId);return true;},async tx=>!!await admit(tx,id),{
     requireClaim:true,capability:{root_id:rootId,workspace:observation,receipt:{version:'2',threadId,runId:id,step:packet.step,
      callId:command.id,action:packet.action,inputHash:packet.inputHash,policy:uiPolicy,source,after,status:'verified',execution:'finished',verification:'passed'}},
    });
   expect(next.next).toBeDefined();
   return {runId:next.next!,after};
  }
  const inspected=await advance(rootId,{id:randomUUID(),kind:'inspect',feature},snapshot());
  const located=await advance(inspected.runId,{id:randomUUID(),kind:'act',feature,controlId:'repair-location',
   observationRevision:inspected.after.revision,value:input.location_note},inspected.after,'repair-location');
  const {runId,after}=await advance(located.runId,{id:randomUUID(),kind:'act',feature,controlId:'repair-problem',
   observationRevision:located.after.revision,value:input.problem},located.after,'repair-problem');
  const basis={configured:settings.configured,revision:settings.revision,handler:settings.handler};
  const basisHash=stableHash(basis);
  const basisStepId=(await sql<{id:string}>`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
   VALUES(${runId}::uuid,'facilities_report_route','read','{}'::jsonb,${JSON.stringify(basis)}::jsonb,${basisHash}) RETURNING id`.execute(db)).rows[0]!.id;
  const review:WorkspaceFacilitiesReportReview={scope:{thread_id:threadId,school_id:schoolId,actor_user_id:actor.id,student_id:null},input,basisStepId,basisHash};
  const act={id:randomUUID(),kind:'act',feature,controlId:'review-repair-report',observationRevision:after.revision} satisfies WorkspaceUiCommand;
  expect(await journal.issue(reference,runId,act,[],tx=>admit(tx,runId,true),target,undefined,review)).toBe(true);
  const source=uiCapabilitySourceOf(after);
  await journal.claim(reference,runId,act.id,tx=>admit(tx,runId,true),source);
  const packet=(await journal.entry(reference,runId,act.id)).packet!;
  const stage=()=>journal.accept(reference,runId,{id:act.id,status:'blocked'},false,()=>Promise.resolve(false),
   async tx=>!!await admit(tx,runId,true),{requireClaim:true,capability:{root_id:rootId,receipt:{version:'2',threadId,runId,
    step:packet.step,callId:act.id,action:packet.action,inputHash:packet.inputHash,policy:uiPolicy,source,
    status:'awaiting_input',execution:'not_started',verification:'inconclusive'}}});
  const body={...input,workspace_review:{thread_id:threadId,run_id:runId,root_id:rootId,call_id:act.id}};
  const request={authUser:actor,sessionHash,host:'fixture.example.test',protocol:'https',headers:{[WORKSPACE_UI_BINDING_HEADER]:clientBinding,
   [UI_CAPABILITY_PROTOCOL_HEADER]:'2',[UI_REPAIR_REVIEW_HEADER]:'1',[UI_REPORT_REVIEW_HEADER]:'1',
   [ASSISTANT_EXECUTION_POLICY_HEADER]:JSON.stringify(policy)}} as unknown as AuthenticatedRequest;
  const confirm=(nextBody:unknown=body,req=request,school=schoolId)=>
   f.run<Awaited<ReturnType<FacilitiesController['report']>>>(()=>controller.report({...req,body:nextBody},school));
  const state=async()=>(await sql<{status:string;receipt:unknown}>`SELECT status,receipt FROM agent_actions WHERE id=${input.command_id}::uuid`.execute(db)).rows[0];
  const readOnly=()=>changeAssistantPolicy(db,scope,{...client,mode:'read_only',expected_revision:mode.revision,generation:2,
   request_id:randomUUID()},tx=>journal.revokeThread(tx,threadId));
  return {...f,threadId,body,request,confirm,stage,state,readOnly};
 }

 it('sends one exact self report and reconciles its immutable receipt after progress and revocation',async()=>{
  const f=await preparedReview();
  await expect(f.confirm()).rejects.toThrow(/reached confirmation/i);
  await expect(f.stage()).resolves.toEqual({created:false,reviewStaged:true});
  await expect(f.confirm({...f.body,location_note:'Changed location'})).rejects.toThrow(/exact repair report review/i);
  await expect(f.confirm({...f.body,problem:'Changed problem'})).rejects.toThrow(/exact repair report review/i);
  await expect(f.confirm({...f.body,expected_intake_revision:f.settings.revision+1})).rejects.toThrow(/exact repair report review/i);
  await expect(f.confirm({...f.body,reporter_person_id:f.borrowerPersonId})).rejects.toThrow();
  await expect(f.confirm({...f.body,urgent:true})).rejects.toThrow();
  await expect(f.confirm(f.body,{...f.request,host:'wrong.example.test'})).rejects.toThrow(/different Assistant session/i);
  await expect(f.confirm(f.body,{...f.request,headers:{...f.request.headers,[UI_REPAIR_REVIEW_HEADER]:undefined}})).rejects.toThrow(/original Live Interactive/i);
  await expect(f.confirm(f.body,{...f.request,hostedCampusSimulator:true})).rejects.toThrow(/original Live Interactive/i);
  await expect(f.confirm(f.body,f.request,randomUUID())).rejects.toThrow(/original Live Interactive/i);
  expect(await f.count()).toHaveLength(0);
  const proof={repair_id:f.input.command_id,revision:1,state:'reported'};
  expect(await Promise.all([f.confirm(),f.confirm()])).toEqual([proof,proof]);
  expect(await f.state()).toMatchObject({status:'succeeded',receipt:{result:proof}});
  expect(await f.count()).toEqual([{id:proof.repair_id}]);
  expect(await f.run(()=>f.facilities.detail(f.user,f.schoolId,proof.repair_id))).toMatchObject({
   id:proof.repair_id,revision:1,problem:f.input.problem,location_note:f.input.location_note,reporter:{id:f.custodianPersonId},
  });
  const events=await db.selectFrom('event_outbox').select('id').where('aggregate_id','=',proof.repair_id)
   .where('event_type','=','facilities.repair.reported').execute();
  expect(events).toHaveLength(1);
  await f.run(()=>f.facilities.act(f.user,f.schoolId,proof.repair_id,{command_id:randomUUID(),expected_revision:1,action:'accept'}));
  await f.readOnly();
  await expect(f.confirm()).resolves.toEqual(proof);
  expect(await f.run(()=>f.facilities.detail(f.user,f.schoolId,proof.repair_id))).toMatchObject({state:'accepted',revision:2});
 });

 it('retains a truthful refusal for changed intake and allows the normal manual report',async()=>{
  const f=await preparedReview();
  await f.stage();
  await expect(f.updateSettings()).resolves.toMatchObject({revision:2});
  await expect(f.confirm()).rejects.toThrow(/repair intake changed/i);
  await expect(f.confirm()).rejects.toThrow(/repair intake changed/i);
  expect(await f.state()).toMatchObject({status:'failed',receipt:{result:{refusal:{status:409}}}});
  expect(await f.count()).toHaveLength(0);
  const manual={command_id:randomUUID(),expected_revision:0,location_note:f.input.location_note,problem:f.input.problem};
  await expect(f.confirm(manual)).resolves.toMatchObject({id:manual.command_id,revision:1,state:'reported'});
 });

 it('prevents pending repair confirmation after selecting Read-only',async()=>{
  const f=await preparedReview();
  await f.stage();
  await f.readOnly();
  await expect(f.confirm()).rejects.toThrow();
  expect(await f.count()).toHaveLength(0);
  const {command_id,expected_revision,location_note,problem}=f.input;
  await expect(f.confirm({command_id,expected_revision,location_note,problem})).resolves.toMatchObject({id:command_id,revision:1,state:'reported'});
  await expect(f.confirm()).rejects.toThrow();
  expect((await f.state())?.status).not.toBe('succeeded');
 });

 it('rechecks current canonical reporting authority before any native dispatch',async()=>{
  const f=await preparedReview();
  await f.stage();
  await db.updateTable('school_memberships').set({is_active:false}).where('school_id','=',f.schoolId).where('user_id','=',f.user.id).execute();
  await expect(f.confirm()).rejects.toThrow(/current canonical campus app access/i);
  expect(await f.state()).toMatchObject({status:'failed',receipt:{result:{refusal:{status:403}}}});
  expect(await f.count()).toHaveLength(0);
 });

 it('rolls back native report, intake handoff, and outbox together when the owning action refuses completion',async()=>{
  const f=await preparedReview();
  await f.stage();
  const finish=f.model.finish.bind(f.model);
  const attempt=vi.spyOn(f.model,'finish').mockImplementationOnce(async(...args)=>{
   await finish(...args);
   throw new ConflictException('Synthetic refusal after owning report writes.');
  });
  try{await expect(f.confirm()).rejects.toThrow('Synthetic refusal after owning report writes.');}
  finally{attempt.mockRestore();}
  await expect(f.confirm()).rejects.toThrow('Synthetic refusal after owning report writes.');
  expect(await f.count()).toHaveLength(0);
  expect(await db.selectFrom('facilities_repair_receipts').select('id').where('repair_id','=',f.input.command_id).execute()).toHaveLength(0);
  expect(await db.selectFrom('event_outbox').select('id').where('aggregate_id','=',f.input.command_id).execute()).toHaveLength(0);
  expect(await f.run(()=>f.facilities.confirmation(f.user,f.schoolId,f.input.command_id,f.input.command_id))).toEqual({state:'not_found'});
  expect(await f.state()).toMatchObject({status:'failed',receipt:{result:{refusal:{status:409}}}});
 });

 it('rechecks grant expiry after waiting at the native repair lock',async()=>{
  const f=await preparedReview();
  await f.stage();
  let lockPid!:(pid:number)=>void,unlock!:()=>void;
  const locked=new Promise<number>(resolve=>{lockPid=resolve;}),wait=new Promise<void>(resolve=>{unlock=resolve;});
  const key=`facilities:${f.schoolId}:${f.input.command_id}`;
  const holder=db.transaction().execute(async tx=>{
   await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`.execute(tx);
   lockPid((await sql<{pid:number}>`SELECT pg_backend_pid() AS pid`.execute(tx)).rows[0]!.pid);
   await wait;
  });
  const pid=await locked;
  const attempt=f.confirm().then(result=>({result}),error=>({error}));
  try{
   await vi.waitFor(async()=>expect((await sql`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
    AND ${pid}::int=ANY(pg_blocking_pids(pid))`.execute(db)).rows[0]).toBeDefined());
   await db.updateTable('agent_execution_policies').set({grant_expires_at:sql<Date>`clock_timestamp()-interval '1 second'`})
    .where('thread_id','=',f.threadId).execute();
  }finally{unlock();await holder;}
  expect(await attempt).toMatchObject({error:expect.objectContaining({message:expect.stringContaining('visible session has changed')})});
  expect(await f.count()).toHaveLength(0);
 });

 it('admits a preconditioned ordinary API report only for its exact current or retained intake revision',async()=>{
  const f=await readyCampus();
  const reviewed=(input:WorkspaceFacilitiesReportReviewInput)=>f.run(()=>f.facilities.report(f.borrower,f.schoolId,input));
  await expect(reviewed(f.input)).resolves.toMatchObject({id:f.input.command_id,revision:1,state:'reported'});
  await f.updateSettings();
  await expect(reviewed(f.input)).resolves.toMatchObject({id:f.input.command_id,revision:1,state:'reported'});
  await expect(reviewed({...f.input,expected_intake_revision:2})).rejects.toThrow(/repair intake changed/i);
  await expect(reviewed({...f.input,command_id:randomUUID()})).rejects.toThrow(/repair intake changed/i);
  expect(await f.count()).toEqual([{id:f.input.command_id}]);
 });
});
