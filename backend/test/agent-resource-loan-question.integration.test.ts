import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll,beforeAll,beforeEach,describe,expect,it,vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ResourceLoansController } from '../src/resource-loans/resource-loans.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { createResourceLoanFixture,resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete }=vi.hoisted(()=>({complete:vi.fn()}));
vi.mock('../src/agent/providers.js',async(importOriginal)=>{
  const actual=await importOriginal<typeof Providers>();
  return {...actual,createAgentModel:()=>({provider:'ollama',model:'resource-question-fixture',complete})};
});
const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const name='ask_resource_loan_question';
const find={text:'',calls:[{id:'find',name:'find_tools',arguments:{query:'private borrowing question existing resource loan'}}]};
const read={text:'',calls:[{id:'borrowed',name:'my_resource_borrowing',arguments:{}}]};
const note='I gave this fictional camera kit back. Can you check the return record?';
const ask=(id:string,claim?:string)=>({text:'',calls:[{id:'ask',name,arguments:{record_id:id,kind:claim?'returned_claim':'question',
  note,...(claim?{claimed_return_at:claim}:{})}}]});

describe.skipIf(!isolated)('Exact Resource Loan questions through Chat',()=>{
  let db:DatabaseService;
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('INVITATION_EMAIL_ENABLED','false');
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','resource-question-fixture');
  });
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});
  beforeEach(()=>complete.mockReset());

  async function fixture(){
    const resources=await createResourceLoanFixture(db), controller=new ResourceLoansController(resources.resources);
    const {borrower,user:custodian,schoolId}=resources;
    const loan=await resources.run(()=>resources.resources.issue(custodian,schoolId,{
      command_id:randomUUID(),expected_revision:0,holding_id:resources.holdingId,borrower_person_id:resources.borrowerPersonId,
      due_at:new Date(Date.parse(resources.now)+86_400_000).toISOString(),custody_confirmed:true,custody_purpose:'Synthetic kit loan',
    }));
    // The borrower retains the accepted canonical person link. Give this
    // synthetic account the independently required Assistant portal authority.
    await db.updateTable('school_memberships').set({role:'admin'}).where('school_id','=',schoolId).where('user_id','=',borrower.id).execute();
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',borrower.id).execute();
    const sessionHash=randomUUID(),now=new Date();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:borrower.id,csrf_token:randomUUID(),active_school_id:schoolId,
      created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+60_000),ip_hash:null}).execute();
    const request=(body:unknown={}):AuthenticatedRequest=>({...resourceLoanRequest(borrower),body,requestId:randomUUID(),
      host:'resources.fixture.example.test',protocol:'https',sessionHash,cookies:{},
      headers:{}});
    const sends=vi.fn();
    const dispatch=vi.fn<AgentGateway['dispatch']>((capability,input,scope,_credentials,actionId)=>{
      const command=capability.request?.(input,scope,actionId);
      const base=`/schools/${schoolId}/resources`;
      if(command?.method==='GET' && command.path===`${base}/workspace`)
        return resources.run(()=>controller.workspace(request(),schoolId,{view:'mine'}));
      if(command?.method==='GET' && command.path===`${base}/loans/${loan.id}`)
        return resources.run(()=>controller.detail(request(),schoolId,loan.id,'mine',String(command.query?.question_preflight)));
      if(command?.method==='POST' && command.path===`${base}/loans/${loan.id}/questions`) {
        sends(command.body);
        return resources.run(()=>controller.ask(request(command.body),schoolId,loan.id));
      }
      throw new Error('Only the owning Resources routes are permitted in this fixture.');
    });
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),classPracticeServices(db).school,{dispatch} as unknown as AgentGateway,memory);
    const api=new AgentController(agent,memory), {id:thread}=await api.create(request({portal:'principal'}));
    const run=async(...replies:Providers.ModelReply[])=>{
      for(const reply of replies) complete.mockResolvedValueOnce(reply);
      return (await api.send(request({question:'Ask the custodian about my fictional camera kit loan.',client_id:randomUUID()}),thread)).run_id;
    };
    const actions=(runId:string)=>sql<{id:string;status:string}>`SELECT id,status FROM agent_actions WHERE run_id=${runId}::uuid`.execute(db);
    const stage=async(provided=ask(loan.id))=>{
      const runId=await run(find,read,provided);
      const [action]=await vi.waitFor(async()=>{
        const {rows}=await actions(runId);
        expect(rows[0]?.status).toBe('pending');
        return rows;
      },{timeout:5000});
      return {runId,action:action!};
    };
    return {resources,controller,schoolId,loan,borrower,custodian,api,thread,request,run,stage,actions,sends,dispatch,
      close:()=>agent.onModuleDestroy(),confirm:(action:string)=>api.decide(request({decision:'confirm'}),thread,action)};
  }

  it('reviews the exact custodian and routes one recorded claim without changing custody or replaying the effect',async()=>{
    const f=await fixture();
    try {
      const {runId,action}=await f.stage(ask(f.loan.id,f.loan.issued_at));
      const review=(await f.api.detail(f.request(),f.thread)).runs.find(run=>run.id===runId)?.action;
      expect(review).toMatchObject({id:action.id,capability:name,input:{id:f.loan.id,body:{
        kind:'returned_claim',claimed_return_at:f.loan.issued_at,note,item:f.loan.title,asset_tag:f.loan.asset_tag,
        custodian:f.loan.custodian.label,expected_revision:1,
      }},contract:{control:'approval'}});
      expect(f.sends).not.toHaveBeenCalled();
      const confirmed=await f.confirm(action.id);
      expect(confirmed).toMatchObject({status:'succeeded',receipt:{result:{id:f.loan.id,revision:2,
        recipient_person_id:f.resources.custodianPersonId,delivery:'custodian_work_queue'}}});
      const current=await f.resources.run(()=>f.resources.resources.detail(f.borrower,f.schoolId,f.loan.id,'mine'));
      expect(current).toMatchObject({outstanding_count:f.loan.outstanding_count,state:'outstanding',due_at:f.loan.due_at,
        questions:[{kind:'returned_claim',note,claimed_return_at:f.loan.issued_at}],history:[{action:'question_asked'},{action:'issued'}]});
      const questionId=current.questions[0]!.id;
      expect(confirmed).toMatchObject({receipt:{href:`/areas/resources?view=mine&loan_id=${f.loan.id}&question_id=${questionId}`,result:{question_id:questionId}}});
      expect((await f.resources.run(()=>f.resources.resources.work(f.custodian,f.schoolId))).needs_me)
        .toMatchObject([{question_id:questionId,reviewer:{user_id:f.custodian.id}}]);
      expect(await f.confirm(action.id)).toEqual(confirmed);
      expect(f.sends).toHaveBeenCalledTimes(1);
      const resolved=await f.resources.run(()=>f.resources.resources.answer(f.custodian,f.schoolId,f.loan.id,questionId,{
        command_id:randomUUID(),expected_revision:2,note:'Checked the fictional borrowing question.',
      },true));
      expect(resolved).toMatchObject({revision:3,outstanding_count:f.loan.outstanding_count,questions:[{id:questionId,state:'resolved'}]});
      const retry=await f.resources.run(()=>f.controller.ask(f.request(f.sends.mock.calls[0]?.[0]),f.schoolId,f.loan.id));
      expect(retry).toMatchObject({question_id:questionId,delivery:'custodian_work_queue',revision:2});
      expect(await db.selectFrom('resource_loan_questions').select('id').where('loan_id','=',f.loan.id).execute()).toEqual([{id:questionId}]);
      expect((await f.resources.run(()=>f.resources.resources.work(f.custodian,f.schoolId))).needs_me).toEqual([]);
      await expect(f.resources.run(()=>f.controller.detail(resourceLoanRequest(f.custodian),f.schoolId,f.loan.id,'mine','1')))
        .rejects.toThrow(/exact borrower/i);
    } finally { f.close(); }
  });

  it('invalidates the review when the exact named custodian loses access',async()=>{
    const f=await fixture();
    try {
      const {action}=await f.stage();
      await db.updateTable('school_memberships').set({is_active:false}).where('user_id','=',f.custodian.id).where('school_id','=',f.schoolId).execute();
      expect(await f.confirm(action.id)).toMatchObject({status:'stale'});
      expect(f.sends).not.toHaveBeenCalled();
      expect(await db.selectFrom('resource_loan_questions').select('id').where('loan_id','=',f.loan.id).execute()).toEqual([]);
    } finally { f.close(); }
  });

  it('rejects an outdated delivery revision inside the native writer before the queue changes',async()=>{
    const f=await fixture();
    try {
      const body={command_id:randomUUID(),expected_revision:f.loan.revision,kind:'question',note,
        expected_question_route_revision:'a'.repeat(64)};
      await expect(f.resources.run(()=>f.controller.ask(f.request(body),f.schoolId,f.loan.id)))
        .rejects.toThrow(/recipient changed/i);
      expect(await db.selectFrom('resource_loan_questions').select('id').where('loan_id','=',f.loan.id).execute()).toEqual([]);
      expect((await f.resources.run(()=>f.resources.resources.work(f.custodian,f.schoolId))).needs_me).toEqual([]);
    } finally { f.close(); }
  });
});
