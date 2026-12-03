import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { CampusDatesController } from '../src/campus-dates/campus-dates.controller.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AccessRolesService } from '../src/roles/access-roles.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createCampusDatesFixture } from './campus-dates.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete:vi.fn() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel:()=>({provider:'ollama',model:'calendar-publication-fixture',complete}),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const tool = 'publish_campus_date';
const fields = { title:'Fictional course welcome',description:'Informational planning date.',starts_on:'2027-05-06',category_label:'Campus planning' };
const expected = {...fields,ends_on:fields.starts_on};
const discovery = {text:'',calls:[{id:'find-calendar',name:'find_tools',arguments:{query:'publish important date in campus Calendar'}}]};
const publishCall = {text:'',calls:[{id:'publish-calendar',name:tool,arguments:fields}]};
const listMonth = (date:string)=>({text:'',calls:[{id:'read-calendar',name:'published_campus_dates',arguments:{date}}]});
const findChange = (action:string)=>({text:'',calls:[{id:'find-calendar',name:'find_tools',arguments:{query:`${action} important date in campus Calendar`}}]});
const changeCall = (action:'correct'|'cancel',id:string,body:Record<string,unknown>)=>({text:'',calls:[{
  id:`${action}-calendar`,name:`${action}_campus_date`,arguments:{record_id:id,...body},
}]});

describe.skipIf(!isolated)('Chat publication through the current Campus Dates owner',()=>{
  let db:DatabaseService;
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','calendar-publication-fixture');
  });
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});
  beforeEach(()=>complete.mockReset());

  async function fixture(actorKind:'owner'|'staff'='owner',calendarStaff=false) {
    const dates=await createCampusDatesFixture(db), controller=new CampusDatesController(dates.service);
    const actor=dates[actorKind], portal=actorKind==='owner'?'principal':'teacher';
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',actor.id).execute();
    const access=new AccessRolesService(db);
    const grant=async(permission:string)=>{
      const role=await dates.run(()=>access.save(dates.owner,dates.schoolId,{name:`Fixture ${permission}`,context_kind:'institution',permissions:[permission]}));
      const profile=await db.selectFrom('staff_profiles').select('id').where('school_id','=',dates.schoolId).where('user_id','=',dates.staff.id).executeTakeFirstOrThrow();
      return dates.run(()=>access.assign(dates.owner,dates.schoolId,{role_id:role.id,staff_profile_id:profile.id,
        starts_on:new Date(Date.now()-86_400_000).toISOString().slice(0,10),ends_on:null}));
    };
    if (actorKind==='staff') await grant('ai.use');
    const calendarBinding=calendarStaff ? await grant('calendar.manage') : undefined;
    const sessionHash=randomUUID(),now=new Date();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:actor.id,csrf_token:randomUUID(),active_school_id:dates.schoolId,
      created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+60_000),ip_hash:null}).execute();
    const request=(body:unknown={}):AuthenticatedRequest=>({
      authUser:actor,body,requestId:randomUUID(),ip:'127.0.0.1',host:'calendar.fixture.example.test',protocol:'https',sessionHash,cookies:{},
      headers:{},
    }) as AuthenticatedRequest;
    const writes=vi.fn();
    const dispatch=vi.fn<AgentGateway['dispatch']>(async(capability,input,scope,_credentials,actionId)=>{
      const command=capability.request?.(input,scope,actionId);
      const root=`/schools/${dates.schoolId}/campus-dates`;
      expect(command?.path.startsWith(root)).toBe(true);
      const [id, verb]=command!.path.slice(root.length+1).split('/');
      if(command?.method==='GET') {
        if (id) return dates.run(()=>controller.detail(request(),dates.schoolId,id));
        const query=Object.fromEntries(Object.entries(command.query??{}).map(([key,value])=>[key,String(value)]));
        return dates.run(()=>controller.list(request(),dates.schoolId,query));
      }
      if(command?.method==='POST') {
        writes(command.body);
        if (capability.name===tool && !id) return dates.run(()=>controller.publish(request(),dates.schoolId,command.body));
        if (capability.name==='correct_campus_date' && id && verb==='correct') {
          return dates.run(()=>controller.correct(request(),dates.schoolId,id,command.body));
        }
        if (capability.name==='cancel_campus_date' && id && verb==='cancel') {
          return dates.run(()=>controller.cancel(request(),dates.schoolId,id,command.body));
        }
      }
      throw new Error('This fixture permits only the owning Calendar API.');
    });
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),classPracticeServices(db).school,{dispatch} as unknown as AgentGateway,memory);
    const http=new AgentController(agent,memory), {id:thread}=await http.create(request({portal}));
    const send=async(question='Publish a fictional important date in campus Calendar.')=>
      (await http.send(request({question,client_id:randomUUID()}),thread)).run_id;
    const stage=async(responses:Providers.ModelReply[]=[discovery,publishCall],question?:string)=>{
      for (const response of responses) complete.mockResolvedValueOnce(response);
      const run=await send(question);
      const action=await vi.waitFor(async()=>{
        const [row]=(await sql<{id:string;status:string;input:unknown;basis_step_id:string}>`SELECT id,status,input,basis_step_id
          FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows;
        expect(row?.status).toBe('pending');
        return row!;
      },{timeout:5000});
      return {run,action};
    };
    const writesForCampus=()=>db.selectFrom('campus_dates').selectAll().where('school_id','=',dates.schoolId).execute();
    const confirm=(id:string)=>http.decide(request({decision:'confirm'}),thread,id);
    const close=()=>agent.onModuleDestroy();
    return {...dates,actor,http,thread,writes,dispatch,request,stage,send,writesForCampus,confirm,calendarBinding,close};
  }

  it('presents the exact review, then confirms the existing writer once with a fresh Calendar link', async()=>{
    const f=await fixture();
    try{
      const {run,action}=await f.stage();
      expect(action.input).toEqual({body:expected,basis_id:action.basis_step_id});
      const result=await f.http.detail(f.request(),f.thread);
      expect(result.runs.find(item=>item.id===run)?.action).toMatchObject({
        id:action.id,capability:tool,input:{body:expected},
        contract:{effect:'consequential',control:'approval',presentation:'action_review',confirmation_label:'Publish important date'},
      });
      const basis=(await sql<{capability:string;result:unknown}>`SELECT capability,result FROM agent_tool_steps WHERE id=${action.basis_step_id}::uuid`.execute(db)).rows[0];
      expect(basis).toEqual({capability:'campus_date_publication_basis',result:{from:fields.starts_on,until:fields.starts_on,can_manage:true}});
      expect(await f.writesForCampus()).toHaveLength(0);
      expect(f.writes).not.toHaveBeenCalled();
      expect((await f.http.runEvents(f.request(),f.thread,run)).events.some(event=>event.type.startsWith('TOOL_CALL'))).toBe(false);

      await f.run(()=>f.service.publish(f.owner,f.schoolId,f.input({title:'Independent date on the same day',starts_on:fields.starts_on,ends_on:fields.starts_on})));
      const receipt=await f.confirm(action.id);
      expect(receipt).toMatchObject({status:'succeeded',receipt:{result:{...expected,school_id:f.schoolId,state:'published',revision:1}}});
      expect(f.writes).toHaveBeenCalledExactlyOnceWith({...expected,idempotency_key:action.id,academic_term_id:null,provenance:null});
      const saved=(await f.writesForCampus()).find(item=>item.title===fields.title)!;
      expect(receipt.receipt).toMatchObject({href:`/areas/calendar?date=${fields.starts_on}&entry=milestones%3A${saved.id}`});
      expect(await f.confirm(action.id)).toEqual(receipt);
      const exactRetry=await f.run(()=>f.service.publish(f.owner,f.schoolId,{...expected,idempotency_key:action.id}));
      expect(exactRetry.id).toBe(saved.id);
      expect(f.writes).toHaveBeenCalledTimes(1);
      expect(await db.selectFrom('campus_date_revisions').select('date_id').where('date_id','=',saved.id).execute()).toHaveLength(1);
      expect(await db.selectFrom('event_outbox').select('aggregate_id').where('aggregate_id','=',saved.id).execute()).toHaveLength(1);
      expect(await db.selectFrom('school_calendar_days').select('id').where('school_id','=',f.schoolId).execute()).toHaveLength(0);
    } finally {f.close();}
  });


  it('drops lost staff authority before final dispatch',async()=>{
    const f=await fixture('staff',true);
    try{
      const {action}=await f.stage();
      await db.updateTable('staff_responsibility_assignments').set({status:'revoked',revoked_by:f.owner.id,revoked_at:new Date(),
        revocation_reason:'Synthetic calendar authorization ended'}).where('id','=',f.calendarBinding!.id).execute();
      await expect(f.confirm(action.id)).resolves.toMatchObject({status:'failed',receipt:{message:expect.stringMatching(/no longer permitted/i)}});
      expect(await f.writesForCampus()).toHaveLength(0);
      expect(f.writes).not.toHaveBeenCalled();
    } finally {f.close();}
  });

  it('rejects stale authoring readiness when the current human account link ends',async()=>{
    const f=await fixture();
    try{
      const {action}=await f.stage();
      const {kernel}=f.services(db);
      await f.run(()=>db.transaction().execute(async tx=>{
        const endpoint=await kernel.resolveAccountEndpoint(tx,{school_id:f.schoolId,user_id:f.owner.id,at:f.now});
        if(!endpoint.acting)throw new Error('Synthetic current owner is required.');
        await kernel.closeAccountEndpoint(tx,{school_id:f.schoolId,endpoint_id:endpoint.endpoint_id,actor_user_id:f.owner.id,expected_revision:1,
          effective_at:f.now,disposition:'revoked',reason:'Synthetic authoring readiness changed',source_domain:'staff_operations',
          source_record_id:f.owner.id,source_revision:1,idempotency_key:`calendar-fixture:${f.owner.id}`});
      }));
      await expect(f.confirm(action.id)).resolves.toMatchObject({status:'stale'});
      expect(await f.writesForCampus()).toHaveLength(0);
      expect(f.writes).not.toHaveBeenCalled();
    } finally {f.close();}
  });

  it('corrects the exact publication, then reviews and cancels its latest revision',async()=>{
    const f=await fixture();
    try{
      const term=await db.insertInto('academic_terms').values({school_id:f.schoolId,academic_year:'2027-28',name:'Fixture academic period',
        starts_on:'2027-04-01',ends_on:'2027-10-31',attendance_threshold:'0',updated_by:f.owner.id}).returning('id').executeTakeFirstOrThrow();
      const original=await f.run(()=>f.service.publish(f.owner,f.schoolId,f.input({...expected,academic_term_id:term.id})));
      const changedDay='2027-06-02', correctionCause='Move the one-day campus welcome.';
      const correctedFields={...expected,starts_on:changedDay,ends_on:changedDay};
      const correction=await f.stage([findChange('correct'),listMonth(original.starts_on),
        changeCall('correct',original.id,{starts_on:changedDay,reason:correctionCause})],
        `Move the Calendar publication “${original.title}” from ${original.starts_on} to ${changedDay}. Reason: ${correctionCause}`);
      expect(correction.action.input).toEqual({id:original.id,basis_id:correction.action.basis_step_id,
        body:{...correctedFields,reason:correctionCause,expected_revision:1}});
      const preview=(await f.http.detail(f.request(),f.thread)).runs.find(item=>item.id===correction.run)?.action;
      expect(preview).toMatchObject({href:`/areas/calendar?date=${original.starts_on}&entry=milestones%3A${original.id}`,
        contract:{presentation:'action_review',confirmation_label:'Save date correction'}});
      expect(f.writes).not.toHaveBeenCalled();
      const corrected=await f.confirm(correction.action.id);
      const href=`/areas/calendar?date=${changedDay}&entry=milestones%3A${original.id}`;
      expect(corrected).toMatchObject({status:'succeeded',receipt:{href,
        result:{...correctedFields,id:original.id,revision:2,academic_term_id:term.id,provenance:original.provenance}}});
      expect(f.writes).toHaveBeenNthCalledWith(1,{...correctedFields,reason:correctionCause,expected_revision:1,idempotency_key:correction.action.id});
      expect(await f.confirm(correction.action.id)).toEqual(corrected);
      const cancellationCause='The campus welcome has been withdrawn.';
      const cancellation=await f.stage([findChange('cancel'),listMonth(changedDay),
        changeCall('cancel',original.id,{reason:cancellationCause})],
        `Cancel the Calendar publication “${original.title}” on ${changedDay}. Reason: ${cancellationCause}`);
      expect(cancellation.action.input).toEqual({id:original.id,basis_id:cancellation.action.basis_step_id,
        body:{title:original.title,starts_on:changedDay,ends_on:changedDay,reason:cancellationCause,expected_revision:2}});
      expect((await f.http.detail(f.request(),f.thread)).runs.find(item=>item.id===cancellation.run)?.action)
        .toMatchObject({href,contract:{presentation:'action_review',confirmation_label:'Cancel important date'}});
      expect((await f.writesForCampus()).find(item=>item.id===original.id)).toMatchObject({state:'published',revision:2});
      const cancelled=await f.confirm(cancellation.action.id);
      expect(cancelled).toMatchObject({status:'succeeded',receipt:{href,result:{id:original.id,state:'cancelled',revision:3,cancellation_reason:cancellationCause}}});
      expect(f.writes).toHaveBeenNthCalledWith(2,{reason:cancellationCause,expected_revision:2,idempotency_key:cancellation.action.id});
      expect(await f.confirm(cancellation.action.id)).toEqual(cancelled);
      expect(f.writes).toHaveBeenCalledTimes(2);
      const historical=await f.run(()=>f.service.correct(f.owner,f.schoolId,original.id,{
        ...correctedFields,reason:correctionCause,expected_revision:1,idempotency_key:correction.action.id,
      }));
      expect(historical).toMatchObject({id:original.id,state:'published',revision:2});
      expect(await f.run(()=>f.service.cancel(f.owner,f.schoolId,original.id,{
        reason:cancellationCause,expected_revision:2,idempotency_key:cancellation.action.id,
      }))).toMatchObject({id:original.id,state:'cancelled',revision:3});
      expect((await f.run(()=>f.service.detail(f.member,f.schoolId,original.id))).item)
        .toMatchObject({id:original.id,state:'cancelled',revision:3,cancellation_reason:cancellationCause});
      expect(await db.selectFrom('campus_date_revisions').select('action').where('date_id','=',original.id).orderBy('revision').execute())
        .toEqual([{action:'published'},{action:'corrected'},{action:'cancelled'}]);
    } finally {f.close();}
  });

  it('keeps a stale reviewed cancellation from dispatching after a manual correction',async()=>{
    const f=await fixture();
    try{
      const original=await f.run(()=>f.service.publish(f.owner,f.schoolId,f.input(expected)));
      const {action}=await f.stage([findChange('cancel'),listMonth(original.starts_on),
        changeCall('cancel',original.id,{reason:'Owner requested cancellation.'})],
        `Cancel the Calendar publication “${original.title}” on ${original.starts_on}. Reason: Owner requested cancellation.`);
      await f.run(()=>f.service.correct(f.owner,f.schoolId,original.id,{...expected,title:'Manually corrected',
        expected_revision:1,reason:'Fixture manual correction',idempotency_key:randomUUID()}));
      await expect(f.confirm(action.id)).resolves.toMatchObject({status:'stale'});
      expect(f.writes).not.toHaveBeenCalled();
      expect(await f.writesForCampus()).toMatchObject([{id:original.id,state:'published',revision:2}]);
    } finally {f.close();}
  });
});
