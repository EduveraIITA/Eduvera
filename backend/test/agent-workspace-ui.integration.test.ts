import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type { UiCapabilityCommand, UiCapabilityOwner, UiCapabilitySource, WorkspaceUiCapabilityReceipt } from '../src/agent/workspace-ui-capability-context.js';
import type * as AgentProviders from '../src/agent/providers.js';
import { WORKSPACE_UI_BINDING_HEADER, type WorkspaceUiCommand, type WorkspaceUiResult } from '../src/agent/workspace-ui-tools.js';
import { AuthService } from '../src/auth/auth.service.js';
import { AuditService } from '../src/common/audit.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { RolesService } from '../src/roles/roles.service.js';
import { projectWorkspaceUiCatalog } from '../src/workspace/workspace-ui-discovery.js';
import type { WorkspaceService } from '../src/workspace/workspace.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const {complete} = vi.hoisted(() => ({complete:vi.fn()}));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof AgentProviders>(),
  createAgentModel:() => ({provider:'ollama',model:'isolated-workspace-ui',complete}),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED==='true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const feature='timetable.schedule', date='2027-02-12', nextDate='2027-02-13';
const workspaceOrigin='http://127.0.0.1:8138';
const timetable='/areas/timetable/schedule';
const question='Open the timetable in my workspace and advance one day.';
const finalAnswer='The timetable shows Saturday, February 13.';
const call=(id:string,args:Record<string,unknown>)=>({text:'',calls:[{id,name:'workspace_ui',arguments:args}]});
const search=()=>call('find',{operation:'search',query:'timetable schedule'});
const open=()=>call('open',{operation:'open',feature,context:{date}});
const request=(authUser:AuthUser,body:unknown={},binding?:string,options:Partial<AuthenticatedRequest>={})=>({
  authUser,body,requestId:randomUUID(),ip:'127.0.0.1',headers:binding ? {[WORKSPACE_UI_BINDING_HEADER]:binding} : {},cookies:{},...options,
}) as AuthenticatedRequest;

function deferred() {
  let resolve!: () => void;
  const promise=new Promise<void>(done=>{resolve=done;});
  return {promise,resolve};
}

function observation(onDate:string,revision:string): NonNullable<WorkspaceUiResult['observation']> {
  return {feature,title:'Timetable',href:`${timetable}?date=${onDate}`,revision,controls:[
    {id:'date',label:'Timetable date',kind:'date',enabled:true,value:onDate},
    {id:'next-day',label:'Next day',kind:'button',enabled:true},
  ],summary:`The visible schedule is for ${onDate}.`};
}

describe.skipIf(!isolated)('Assistant workspace UI protocol with PostgreSQL', () => {
  let db:DatabaseService;
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','isolated-workspace-ui');
  });
  beforeEach(()=>complete.mockReset());
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});

  async function fixture(manifestClient = false, calendar = false, campuses = false, reports = false, repairs = false){
    const data=await createClassPracticeFixture(db);
    const user=data.owner, binding=randomUUID();
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',user.id).execute();
    const freshSession=async()=>{
      const token=randomUUID(), hash=AuthService.tokenHash(token), started=new Date();
      await db.insertInto('auth_sessions').values({token_hash:hash, user_id:user.id, csrf_token:randomUUID(),
        active_school_id:data.schoolId, created_at:started, last_seen_at:started, expires_at:new Date(started.getTime()+60_000), ip_hash:null}).execute();
      return {token,hash};
    };
    const session=await freshSession();
    const policyClient=randomUUID(), viewSession=randomUUID();
    let policyReference: Record<string, unknown>|undefined;
    const sessionRequest=(body:unknown={}, clientBinding=binding, sessionHash=session.hash)=>request(user,body,clientBinding,{
      sessionHash,protocol:'http',host:'127.0.0.1:8138',
      headers: {host:'127.0.0.1:8138',[WORKSPACE_UI_BINDING_HEADER]:clientBinding, ...(policyReference ? {'x-thatcampus-assistant-policy': JSON.stringify(policyReference)} : {}), ...(manifestClient ? {'x-thatcampus-workspace-ui-manifest':'1'} : {})},
    });
    let permitted=true;
    const uiFeatures=vi.fn<WorkspaceService['uiFeatures']>(req=>{
      expect(req.authUser.id).toBe(user.id);
      const scopes=[{kind:'institution' as const,id:data.schoolId}];
      const capabilities=['timetable.view'];
      return Promise.resolve(projectWorkspaceUiCatalog({revision:permitted?'fixture-authorized':'fixture-revoked',
        context:{access_scope:'campus'},
        areas:permitted?[{key:'timetable',label:'Timetable',description:'Schedule',href:'/areas/timetable',icon:'calendar',
          attention_count:0,scopes,capabilities,surfaces:[{key:'schedule',label:'Schedule',href:timetable,scopes,capabilities}]},
          ...(calendar ? [{key:'calendar',label:'Calendar',description:'Important dates',href:'/areas/calendar',icon:'calendar' as const,
            attention_count:0,scopes,capabilities:['campus_dates.published'],surfaces:[{key:'manage',label:'Manage Calendar',
              href:'/areas/calendar?surface=manage',scopes,capabilities:['campus_dates.published']}]}] : []),
          ...(reports ? [{key:'reports',label:'Reports',description:'Report releases',href:'/areas/reports',icon:'insights' as const,
            attention_count:0,scopes,capabilities:['reports.comment'],surfaces:[{key:'remarks',label:'Reports & remarks',
              href:'/areas/reports/remarks',scopes,capabilities:['reports.comment']}]}] : []),
          ...(repairs ? [{key:'facilities',label:'Facilities',description:'Repairs and maintenance',href:'/areas/facilities',icon:'facilities' as const,
            attention_count:0,scopes,capabilities:['facilities.report'],surfaces:[{key:'repairs',label:'Repairs & maintenance',
              href:'/areas/facilities',scopes,capabilities:['facilities.report']}]}] : [])]:[],
        more:{groups:campuses && permitted ? [{ key:'account', label:'Account', items:[{ key:'account', label:'Account', href:'/more/account', scopes, capabilities:[] }] }] : []},
      },false,true,reports));
    });
    const dispatch=vi.fn<AgentGateway['dispatch']>(capability=>{
      if (campuses && capability.name==='campus_workspace_capacity') return Promise.resolve({ count:1, limit:10 });
      if (capability.kind!=='read' || capability.name!=='scheduled_activities' && !(calendar && capability.name==='published_campus_dates')) {
        throw new Error('The fixture permits only its registered reads');
      }
      return Promise.resolve({items:[],total_pages:1});
    });
    const memory=new AgentMemoryService(db);
    const roles=new RolesService(db);
    const auth=new AuthService(db,new AuditService(db),roles,new ProgressiveWorkspaceProvisioner(data.core));
    const makeAgent = () => new AgentService(db,roles,data.school,{dispatch} as unknown as AgentGateway,memory,{uiFeatures} as unknown as WorkspaceService);
    let agent=makeAgent();
    const http=new AgentController(agent,memory);
    const {id:thread}=await http.create(request(user,{portal:'principal'}));
    const select=async (mode:'chat'|'interactive'|'read_only', presentation='compact')=>{
      const current=await http.executionPolicy(sessionRequest(),thread,{client_id:policyClient});
      const next=await http.setExecutionPolicy(sessionRequest({expected_revision:current.revision,mode,client_id:policyClient,
        view_session:viewSession,generation:current.generation+1,presentation,request_id:randomUUID()}),thread);
      policyReference={version:next.version,context_id:next.context_id,revision:next.revision,client_id:policyClient,
        view_session:viewSession,generation:next.generation,...(next.grant?{grant_id:next.grant.id}:{})};
      return policyReference;
    };
    const send=async (message=question, sessionHash=session.hash)=>{
      if (!policyReference) await select('interactive');
      const {run_id}=await http.send(sessionRequest({question:message,client_id:randomUUID()},binding,sessionHash),thread);
      return run_id;
    };
    const events=(runId:string)=>http.runEvents(sessionRequest(),thread,runId);
    const packet=async(runId:string)=>{
      await vi.waitFor(async()=>expect((await events(runId)).events.at(-1)?.type).toBe('RUN_FINISHED'),{timeout:5000});
      return events(runId);
    };
    const command=async(runId:string):Promise<WorkspaceUiCommand>=>{
      const {events}=await packet(runId);
      const start=events.find(event=>event.type==='TOOL_CALL_START'&&event.toolCallName==='workspace_ui');
      if (start?.type!=='TOOL_CALL_START') throw new Error('Expected an executable workspace control');
      const args=events.find(event=>event.type==='TOOL_CALL_ARGS'&&event.toolCallId===start.toolCallId);
      if (args?.type!=='TOOL_CALL_ARGS') throw new Error('Expected an exact workspace control payload');
      expect(events.at(-1)).toMatchObject({outcome:{type:'success',pendingToolCallIds:[start.toolCallId]}});
      return {id:start.toolCallId,...JSON.parse(args.delta)};
    };
    const receipt=(runId:string,input:unknown)=>http.workspaceUiResult(sessionRequest(input),thread,runId);
    const stop=(rootId:string)=>http.workspaceUiStop(sessionRequest(),thread,rootId);
    const count=async()=>Number((await sql<{total:number}>`SELECT count(*)::int AS total FROM agent_runs WHERE thread_id=${thread}::uuid`.execute(db)).rows[0]?.total);
    const actionCount=async()=>Number((await sql<{total:number}>`SELECT count(*)::int AS total FROM agent_actions action JOIN agent_runs run ON run.id=action.run_id WHERE run.thread_id=${thread}::uuid`.execute(db)).rows[0]?.total);
    return {http,user,other:data.learner.actor,binding,thread,send,select,events,packet,command,receipt,stop,count,actionCount,dispatch,
      auth,session,freshSession,sessionRequest,pro:(enabled:boolean)=>auth.setProFeatures(user,{enabled},sessionRequest()),
      async restart() { await agent.onModuleDestroy(); agent=makeAgent(); return new AgentController(agent,memory); },
      revoke:()=>{permitted=false;},close:()=>agent.onModuleDestroy()};
  }

  async function receiptProtocol(f: Awaited<ReturnType<typeof fixture>>, reviewRequests: boolean | '3' | '5' = false) {
    await f.select('interactive');
    const policyHeader = f.sessionRequest().headers['x-thatcampus-assistant-policy'];
    const reviewVersion = reviewRequests === true ? '1' : reviewRequests;
    const featureHeaders: Record<string,string> = reviewVersion === '3' || reviewVersion === '5'
      ? { 'x-thatcampus-ui-report-review':'1', 'x-thatcampus-ui-declared-routes':'1', 'x-thatcampus-ui-review-requests':reviewVersion,
        ...(reviewVersion === '5' ? { 'x-thatcampus-ui-repair-review':'1','x-thatcampus-ui-assignment-work':'1' } : {}) } : {};
    const handshake = f.sessionRequest();
    const context = await f.http.uiCapabilities({ ...handshake, headers:{...handshake.headers,...featureHeaders} }, f.thread,
      { origin:workspaceOrigin, step_receipts:'2', ...(reviewVersion ? { review_requests:reviewVersion } : {}) });
    const digest = createHash('sha256').update(['workspace-ui-scope.v2',context.policy.contextId,
      String(context.policy.revision),context.policy.grant].join('\0')).digest('hex');
    const owner = (variant: 'shell' | 'timetable'): UiCapabilityOwner => ({
      definition:variant === 'shell' ? { id:'workspace-shell', revision:1, variant:'focused-route' }
        : { id:'timetable-assigned', revision:1, variant:'schedule' },
      scope:digest, instance:randomUUID(), registrationEpoch:1,
    });
    const requestV2 = (body: unknown = {}) => {
      const source = f.sessionRequest(body);
      return { ...source, headers:{...source.headers,...featureHeaders,'x-thatcampus-ui-capabilities':'2','x-thatcampus-assistant-policy':policyHeader} };
    };
    async function send(message = question) {
      const result = await f.http.send(requestV2({question:message, client_id:randomUUID(),
        ui_capability_context:{...context,legacyCompatibility:{context:{screen:'workspace',tools:['open_timetable','open_virtual_campus']},
          workflowSteps:true,buildingSelection:true}}}), f.thread);
      return result.run_id;
    }
    async function packet(runId: string): Promise<UiCapabilityCommand> {
      return vi.waitFor(async () => {
        const { events } = await f.http.runEvents(requestV2(), f.thread, runId);
        const start = events.find(event => event.type === 'TOOL_CALL_START' && event.toolCallName === 'workspace_ui_v2');
        if (start?.type !== 'TOOL_CALL_START') throw new Error(`A typed app control was not offered. ${JSON.stringify(events)}`);
        const args = events.find(event => event.type === 'TOOL_CALL_ARGS' && event.toolCallId === start.toolCallId);
        if (args?.type !== 'TOOL_CALL_ARGS') throw new Error('The typed app control had no payload.');
        const packet = JSON.parse(args.delta) as UiCapabilityCommand;
        expect(packet.command.id).toBe(start.toolCallId);
        expect(events.at(-1)).toMatchObject({outcome:{type:'success',pendingToolCallIds:[packet.command.id]}});
        return packet;
      }, {timeout:5000});
    }
    const source = (current: UiCapabilityOwner): UiCapabilitySource => ({
      owner:current, observationId:randomUUID(), revision:randomUUID(), observedAt:new Date().toISOString(),
    });
    const claim = (rootId: string, runId: string, step: UiCapabilityCommand, from: UiCapabilitySource) =>
      f.http.admitWorkspaceUi(requestV2({root_id:rootId,call_id:step.command.id,source:from}),f.thread,runId);
    const basis = (runId: string, step: UiCapabilityCommand, from: UiCapabilitySource) => ({
      version:'2' as const, threadId:f.thread, runId, step:step.step, callId:step.command.id,
      action:step.action, inputHash:step.inputHash, policy:step.policy, source:from,
    });
    function result(rootId: string, runId: string, step: UiCapabilityCommand, from: UiCapabilitySource, to: UiCapabilityOwner,
      day: string, partial = false): WorkspaceUiCapabilityReceipt {
      const revision = randomUUID();
      const after = { owner:to, id:randomUUID(), revision, observedAt:new Date().toISOString(),
        values:{date:{kind:'calendar_day' as const,date:day}} };
      let workspace = observation(day, revision);
      if (partial) workspace = {
        ...workspace, controls:workspace.controls.filter(control => control.id === 'date').map(control => ({...control,enabled:false})),
      };
      return { root_id:rootId, receipt:{
        ...basis(runId,step,from), destination:to,
        ...(partial ? {status:'partial',execution:'finished',verification:'inconclusive',after:{...after,readiness:'blocked'}}
          : {status:'verified',execution:'finished',verification:'passed',after:{...after,readiness:'ready'}}),
      }, workspace };
    }
    const acknowledge = (runId: string, body: unknown) => f.http.workspaceUiReceipt(requestV2(body),f.thread,runId);
    return { context, owner, requestV2, send, packet, source, claim, basis, result, acknowledge };
  }

  it('stages an exact managed campus review and rejects confirmation through the conversation API', async () => {
    const f = await fixture(false, false, true);
    try {
      const client = await receiptProtocol(f, true);
      expect(client.context.reviewRequests).toBe('1');
      const feature = 'account.campuses', href = '/more/account/campuses', name = 'Synthetic North Campus';
      const campus = { ...client.owner('timetable'), definition:{ id:'campus-workspaces', revision:1, variant:'workspace-and-unsent-campus' } };
      const openingSource = client.source(client.owner('shell'));
      type Controls = NonNullable<WorkspaceUiResult['observation']>['controls'];
      const button = (id:string): Controls[number] => ({ id,kind:'button',label:id,enabled:true });
      const acknowledge = async (root: string, run: string, step: UiCapabilityCommand, source: UiCapabilitySource,
        controls: Controls, compared?: string) => {
        const afterSource = client.source(campus);
        const after = { id:afterSource.observationId, revision:afterSource.revision, observedAt:afterSource.observedAt, owner:campus,
          readiness:'ready' as const, values:compared ? { [compared]:{ kind:'matches_requested_value' as const, matches:true } } : {} };
        const result = await client.acknowledge(run, { root_id:root, workspace:{ feature, href, title:'Your campuses', revision:after.revision, controls },
          receipt:{ ...client.basis(run,step,source), ...(step.command.kind==='open' ? { destination:campus } : {}),
            status:'verified',execution:'finished',verification:'passed',after } });
        expect(result.next_run_id).toBeTruthy();
        return { run:result.next_run_id!, source:afterSource };
      };
      const nextAct = (id:string,value?:string) => (messages: AgentProviders.ModelMessage[]) => {
        const context = messages.findLast(message => message.content.startsWith('Result from the app for the previous interface step'));
        const { latestResult } = JSON.parse(context?.content.split('\n')[1] ?? '{}') as { latestResult?: { observation: { revision:string } } };
        return call(id, { operation:'act',feature,controlId:id,observationRevision:latestResult?.observation.revision,
          ...(value === undefined ? {} : { value }) });
      };
      complete.mockResolvedValueOnce(call('find-campus',{ operation:'search',query:'Your campuses' }))
        .mockResolvedValueOnce(call('open-campus',{ operation:'open', feature }));
      const root = await client.send(`Create a new campus named ${name}. Present the exact review.`);
      const open = await client.packet(root);
      expect(open.command).toMatchObject({ kind:'open', href });
      await client.claim(root,root,open,openingSource);
      complete.mockImplementationOnce(nextAct('start-campus-form'));
      const opened = await acknowledge(root,root,open,openingSource,[button('start-campus-form')]);
      const start = await client.packet(opened.run);
      await client.claim(root,opened.run,start,opened.source);
      const draft = { id:'campus-name',kind:'text' as const,label:'Campus name',enabled:true };
      complete.mockImplementationOnce(nextAct('campus-name',name));
      const form = await acknowledge(root,opened.run,start,opened.source,[draft]);
      const setName = await client.packet(form.run);
      await client.claim(root,form.run,setName,form.source);
      const named = await acknowledge(root,form.run,setName,form.source,[{ ...draft,enabled:false },button('review-create-campus')],'campus-name');
      const review = await client.packet(named.run);
      expect(complete).toHaveBeenCalledTimes(4);
      const admitted = await client.claim(root,named.run,review,named.source) as { review?: { actionId:string; name:string; kind:string } };
      expect(admitted.review).toMatchObject({ name,kind:'campus_creation' });
      expect(await f.actionCount()).toBe(0);
      const pause = { root_id:root, receipt:{ ...client.basis(named.run,review,named.source),
        status:'awaiting_input',execution:'not_started',verification:'inconclusive' } };
      expect(await client.acknowledge(named.run,pause)).toEqual({ next_run_id:null,review_staged:true });
      expect(await client.acknowledge(named.run,pause)).toEqual({ next_run_id:null,review_staged:true });
      expect(await f.actionCount()).toBe(1);
      const read = client.requestV2();
      const withReview = { ...read, headers:{ ...read.headers,'x-thatcampus-ui-review-requests':'1' } };
      const detailed = await f.http.detail(withReview,f.thread);
      expect(detailed.runs.find(run => run.id === named.run)?.action).toMatchObject({ id:admitted.review?.actionId, status:'pending',review_location:'workspace' });
      expect((await f.http.detail(read,f.thread)).runs.find(run => run.id === named.run)?.action).toBeNull();
      await expect(f.http.decide(client.requestV2({decision:'confirm'}),f.thread,admitted.review!.actionId)).rejects.toThrow('Your campuses form');
      await expect(client.send('Do another thing.')).rejects.toThrow('pending action');
      expect(f.dispatch.mock.calls.every(([capability]) => capability.kind === 'read')).toBe(true);
      await f.select('read_only');
      await expect(client.acknowledge(named.run,pause)).rejects.toThrow();
      expect((await f.http.detail(withReview,f.thread)).runs.find(run => run.id === named.run)?.action?.status).toBe('rejected');
    } finally { await f.close(); }
  });

  it('keeps the new review action out of discovery for v2 clients that did not opt in', async () => {
    const f = await fixture(false, false, true);
    try {
      const client = await receiptProtocol(f);
      expect(client.context.reviewRequests).toBeUndefined();
      await expect(f.http.uiCapabilities(f.sessionRequest(), f.thread, {
        origin:workspaceOrigin, review_requests:'1',
      })).rejects.toThrow();
      complete.mockResolvedValueOnce(call('campus-search', { operation:'search',query:'Your campuses' }))
        .mockResolvedValueOnce({ text:'Your campuses is available.', calls:[] });
      const root = await client.send('Where is Your campuses?');
      await f.packet(root);
      const result = (complete.mock.calls[1]?.[0] as AgentProviders.ModelMessage[] | undefined)?.findLast(message => message.role === 'tool');
      expect(result?.content).toContain('start-campus-form');
      expect(result?.content).not.toContain('review-create-campus');
      expect(await f.actionCount()).toBe(0);
    } finally { await f.close(); }
  });

  it('negotiates typed v2 commands and continues only from source-bound, verified receipts', async () => {
    const f = await fixture();
    try {
      const client = await receiptProtocol(f);
      expect(client.context.stepReceipts).toBe('2');
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const root = await client.send();
      const first = await client.packet(root);
      expect(first).toMatchObject({version:'2',step:1,action:{id:'workspace.open',revision:1,variant:feature},policy:client.context.policy,
        command:{kind:'open',href:`${timetable}?date=${date}`}});
      const tools = complete.mock.calls[0]?.[1] as {name:string}[];
      expect(tools.some(tool=>tool.name==='open_timetable')).toBe(false);
      expect(tools.some(tool=>tool.name==='open_virtual_campus')).toBe(true);
      expect((await f.events(root)).events.some(event => event.type === 'TOOL_CALL_START')).toBe(false);
      const from = client.source(client.owner('shell'));
      const to = client.owner('timetable');
      const receipt = client.result(root,root,first,from,to,date);
      await expect(client.acknowledge(root,receipt)).rejects.toThrow('admitted source');
      await expect(f.http.admitWorkspaceUi(client.requestV2({root_id:root,call_id:first.command.id}),f.thread,root)).rejects.toThrow('admission protocol');
      await expect(client.claim(root,root,first,{...from,owner:{...from.owner,scope:'0'.repeat(64)}})).rejects.toThrow('outside the authorized workspace');
      expect(await client.claim(root,root,first,from)).toEqual({admitted:true});
      await expect(client.claim(root,root,first,from)).rejects.toThrow('already admitted');
      const afterClaim=await f.http.runEvents(client.requestV2(),f.thread,root);
      expect(afterClaim.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      await expect(f.http.workspaceUiResult(client.requestV2({root_id:root,result:{id:first.command.id,status:'stopped'}}),f.thread,root))
        .rejects.toThrow('original receipt protocol');
      await expect(client.acknowledge(root,{...receipt,receipt:{...receipt.receipt,inputHash:'0'.repeat(64)}})).rejects.toThrow('original step');
      await expect(client.acknowledge(root,{...receipt,receipt:{...receipt.receipt,source:{...from,observationId:randomUUID()}}})).rejects.toThrow('admitted source');
      complete.mockResolvedValueOnce(call('advance',{operation:'act',feature,observationRevision:receipt.workspace!.revision,controlId:'next-day'}));
      const {next_run_id:next} = await client.acknowledge(root,receipt);
      expect(next).toBeTruthy();
      expect(await client.acknowledge(root,receipt)).toEqual({next_run_id:next});
      await expect(client.acknowledge(root,{...receipt,workspace:{...receipt.workspace,summary:'a different submission'}})).rejects.toThrow('different result');
      const second = await client.packet(next!);
      expect(second).toMatchObject({step:2,action:{id:'workspace.act',variant:feature},command:{kind:'act',controlId:'next-day'}});
      const after = (receipt.receipt as Extract<WorkspaceUiCapabilityReceipt['receipt'],{status:'verified'}>).after;
      const nextSource = { owner:after.owner, observationId:after.id, revision:after.revision, observedAt:after.observedAt };
      await expect(client.claim(root,next!,second,{...nextSource,observationId:randomUUID()})).rejects.toThrow('last verified observation');
      expect(await client.claim(root,next!,second,nextSource)).toEqual({admitted:true});
      await expect(client.acknowledge(next!,client.result(root,next!,second,nextSource,client.owner('timetable'),date))).rejects.toThrow('selected date');
      const partial = client.result(root,next!,second,nextSource,client.owner('timetable'),nextDate,true);
      expect(await client.acknowledge(next!,partial)).toEqual({next_run_id:null});
      const detail=await f.http.detail(f.sessionRequest(),f.thread);
      expect(detail.runs.find(run=>run.id===next)?.answer).toContain(`selected ${nextDate}`);
      expect(await f.count()).toBe(2);
      const retained=(await sql<{proof:unknown;textStored:boolean}>`SELECT result->'entries'->1->'receipt'->'capability' AS proof,
        (result->'entries'->1->'receipt') ? 'workspace' AS "textStored" FROM agent_tool_steps WHERE id=${root}::uuid`.execute(db)).rows[0];
      expect(retained).toMatchObject({proof:{status:'partial',verification:'inconclusive',inputHash:second.inputHash},textStored:false});
    } finally { await f.close(); }
  });

  it('preserves verified late v2 proof across stop or mode change without reviving execution', async () => {
    const f = await fixture();
    try {
      const client = await receiptProtocol(f);
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const root = await client.send();
      const step = await client.packet(root);
      const from = client.source(client.owner('shell'));
      expect(await client.claim(root,root,step,from)).toEqual({admitted:true});
      await f.select('read_only');
      const result = client.result(root,root,step,from,client.owner('timetable'),date);
      const otherOrigin = { ...client.requestV2(result), host:'127.0.0.1:8140' };
      await expect(f.http.workspaceUiReceipt(otherOrigin, f.thread, root)).rejects.toThrow('another Interactive grant');
      await expect(client.acknowledge(root,{...result,receipt:{...result.receipt,destination:{...from.owner}}})).rejects.toThrow();
      expect(await client.acknowledge(root,result)).toEqual({next_run_id:null});
      expect(await client.acknowledge(root,result)).toEqual({next_run_id:null});
      const retained=(await sql<{proof:unknown}>`SELECT result->'entries'->0->'receipt'->'capability' AS proof
        FROM agent_tool_steps WHERE id=${root}::uuid`.execute(db)).rows[0];
      expect(retained?.proof).toMatchObject({status:'verified',after:{values:{date:{kind:'calendar_day',date}}}});
      expect(await f.count()).toBe(1);
      await expect(client.claim(root,root,step,from)).rejects.toThrow();
    } finally { await f.close(); }
  });

  it('routes cancellation of a managed continuation through its original workspace journal', async () => {
    const f = await fixture();
    try {
      const client = await receiptProtocol(f);
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const root = await client.send();
      const first = await client.packet(root);
      const from = client.source(client.owner('shell'));
      await client.claim(root, root, first, from);
      const opened = client.result(root, root, first, from, client.owner('timetable'), date);
      complete.mockResolvedValueOnce(call('advance', { operation:'act', feature,
        observationRevision:opened.workspace!.revision, controlId:'next-day' }));
      const { next_run_id: next } = await client.acknowledge(root, opened);
      const moving = await client.packet(next!);
      const unbound: AuthenticatedRequest = client.requestV2();
      delete unbound.headers[WORKSPACE_UI_BINDING_HEADER];
      await expect(f.http.cancel(unbound, f.thread, next!)).rejects.toThrow('original Assistant workspace');
      await expect(f.http.cancel(client.requestV2(), f.thread, next!)).resolves.toMatchObject({ stopped:true });
      const prior = (opened.receipt as Extract<WorkspaceUiCapabilityReceipt['receipt'],{status:'verified'}>).after;
      await expect(client.claim(root, next!, moving, { owner:prior.owner, observationId:prior.id,
        revision:prior.revision, observedAt:prior.observedAt })).rejects.toThrow();
    } finally { await f.close(); }
  });

  it('verifies the managed month change using the selected date and clips it to the destination month', async () => {
    const f = await fixture(false,true);
    try {
      const client = await receiptProtocol(f);
      const feature = 'calendar.manage', route = '/areas/calendar?surface=manage';
      const january = '2027-01-31', february = '2027-02-28';
      complete.mockResolvedValueOnce(call('find-calendar',{operation:'search',query:'Calendar'}))
        .mockResolvedValueOnce(call('open-calendar',{operation:'open',feature,context:{date:january}}));
      const root = await client.send('Open Calendar on January 31, then go to the next month.');
      const opening = await client.packet(root);
      const source = client.source(client.owner('shell'));
      const owner = { ...client.owner('timetable'), definition:{id:'calendar-browse',revision:1,variant:'manage'} };
      const calendarResult = (runId: string, step: UiCapabilityCommand, from: UiCapabilitySource, day: string) => {
        const result = client.result(root,runId,step,from,owner,day);
        return {...result,workspace:{...result.workspace!,feature,href:`${route}&date=${day}`,title:'Calendar',
          controls:[{id:'date',label:'Choose calendar date',kind:'date',enabled:true,value:day},
            {id:'next-month',label:'Next month',kind:'button',enabled:true}]}};
      };
      await client.claim(root,root,opening,source);
      const opened = calendarResult(root,opening,source,january);
      complete.mockResolvedValueOnce(call('advance-month',{operation:'act',feature,observationRevision:opened.workspace.revision,controlId:'next-month'}));
      const {next_run_id:next} = await client.acknowledge(root,opened);
      expect(next).toBeTruthy();
      const moving = await client.packet(next!);
      const prior = (opened.receipt as Extract<WorkspaceUiCapabilityReceipt['receipt'],{status:'verified'}>).after;
      const from = { owner:prior.owner, observationId:prior.id, revision:prior.revision, observedAt:prior.observedAt };
      await client.claim(root,next!,moving,from);
      await expect(client.acknowledge(next!,calendarResult(next!,moving,from,'2027-02-27'))).rejects.toThrow('selected date');
      complete.mockResolvedValueOnce({text:'Calendar is showing February 28.',calls:[]});
      const {next_run_id:settled} = await client.acknowledge(next!,calendarResult(next!,moving,from,february));
      expect(settled).toBeTruthy();
      await f.packet(settled!);
      expect(await f.count()).toBe(3);
    } finally { await f.close(); }
  });

  it('refuses an older app step after a newer question starts under the same grant', async () => {
    const f = await fixture();
    try {
      const client = await receiptProtocol(f);
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const root = await client.send();
      const step = await client.packet(root);
      complete.mockResolvedValueOnce({text:'The new request is complete.',calls:[]});
      const newer = await client.send('Answer this new question in the conversation instead.');
      expect(newer).not.toBe(root);
      await expect(client.claim(root,root,step,client.source(client.owner('shell')))).rejects.toThrow('superseded');
      expect((await f.events(root)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
    } finally { await f.close(); }
  });

  it('recovers expired v2 steps after service restart without replaying app controls', async () => {
    const f = await fixture();
    try {
      const client = await receiptProtocol(f);
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const missed = await client.send();
      const missedStep = await client.packet(missed);
      complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
      const original = await client.send();
      const step = await client.packet(original);
      const from = client.source(client.owner('shell'));
      expect(await client.claim(original,original,step,from)).toEqual({admitted:true});
      // Expire the exact fixture journals while retaining the originating grant.
      await sql`UPDATE agent_tool_steps SET created_at=clock_timestamp()-interval '6 minutes'
        WHERE id IN (${missed}::uuid,${original}::uuid)`.execute(db);
      const restarted = await f.restart();
      const detail = await restarted.detail(f.sessionRequest(),f.thread);
      expect(detail.runs.find(run=>run.id===missed)).toMatchObject({progress:'Expired',answer:expect.stringContaining('did not run')});
      expect(detail.runs.find(run=>run.id===original)).toMatchObject({progress:'Check the app result',answer:expect.stringContaining('verify the result before trying again')});
      const expiredEvent = await restarted.runEvents(client.requestV2(),f.thread,original);
      expect(expiredEvent.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const missedSource = client.source(client.owner('shell'));
      await expect(restarted.workspaceUiReceipt(client.requestV2(client.result(missed,missed,missedStep,missedSource,client.owner('timetable'),date)),f.thread,missed))
        .rejects.toThrow('admitted source');
      const lateProof = client.result(original,original,step,from,client.owner('timetable'),date);
      expect(await restarted.workspaceUiReceipt(client.requestV2(lateProof),f.thread,original)).toEqual({next_run_id:null});
      const retained = (await sql<{proof:unknown}>`SELECT result->'entries'->0->'receipt'->'capability' AS proof
        FROM agent_tool_steps WHERE id=${original}::uuid`.execute(db)).rows[0];
      expect(retained?.proof).toMatchObject({status:'verified',callId:step.command.id});
      expect(await f.count()).toBe(2);
    } finally { await f.close(); }
  });

  it('negotiates a separate v2 context, authenticates its exact projection, and binds replay', async()=>{
    const f=await fixture();
    try {
      await f.select('chat');
      await expect(f.http.uiCapabilities(f.sessionRequest(),f.thread,{origin:workspaceOrigin})).rejects.toThrow('Interactive grant');
      await f.select('interactive');
      await expect(f.http.uiCapabilities(f.sessionRequest(),f.thread,{origin:'https://other.example'})).rejects.toThrow('another server origin');
      const context=await f.http.uiCapabilities(f.sessionRequest(),f.thread,{origin:workspaceOrigin});
      expect(context).toMatchObject({version:'2',catalogueRevision:'workspace-ui-definition.1',origin:workspaceOrigin});
      const scope=createHash('sha256').update(['workspace-ui-scope.v2',context.policy.contextId,
        String(context.policy.revision),context.policy.grant].join('\0')).digest('hex');
      const active={id:randomUUID(),revision:randomUUID(),owner:{definition:{id:'timetable-assigned',revision:1,variant:'schedule'},
        scope,instance:randomUUID(),registrationEpoch:1},observedAt:new Date().toISOString(),readiness:'ready',
        values:{date:{kind:'calendar_day',date}}};
      const body={question,client_id:randomUUID(),ui_capability_context:{...context,active}};
      const v2=(input:unknown, extraHeaders:Record<string,string>={})=>{
        const base=f.sessionRequest(input);
        return {...base,headers:{...base.headers,'x-thatcampus-ui-capabilities':'2',...extraHeaders}};
      };
      await expect(f.http.send(f.sessionRequest(body),f.thread)).rejects.toThrow('one supported');
      await expect(f.http.send(v2(body,{'x-thatcampus-workspace-ui-manifest':'1'}),f.thread)).rejects.toThrow('one supported');
      await expect(f.http.send(v2({...body,ui_capability_context:{...context,active:{...active,values:{private_note:{kind:'matches_requested_value',matches:true}}}}}),f.thread))
        .rejects.toThrow('allowed projection');
      await expect(f.http.send(v2({...body,ui_capability_context:{...context,active:{...active,owner:{...active.owner,scope:'0'.repeat(64)}}}}),f.thread))
        .rejects.toThrow('another scope');
      await expect(f.http.send(v2({...body,ui_capability_context:{...context,catalogueRevision:'future.9'}}),f.thread))
        .rejects.toThrow('definitions or the Interactive grant changed');
      complete.mockResolvedValueOnce({text:'Ready to inspect the app.',calls:[]});
      const run=await f.http.send(v2(body),f.thread);
      await f.packet(run.run_id);
      expect(await f.http.send(v2(body),f.thread)).toEqual(run);
      await expect(f.http.send(f.sessionRequest({question,client_id:body.client_id}),f.thread)).rejects.toThrow('message key');
      expect(JSON.stringify(complete.mock.calls[0]?.[0])).toContain('Starting workspace observation');
      expect(JSON.stringify(complete.mock.calls[0]?.[0])).not.toContain(scope);
      await f.select('read_only');
      await expect(f.http.send(v2(body),f.thread)).rejects.toThrow('message key was already used');
      await expect(f.http.send(v2({...body,client_id:randomUUID()}),f.thread)).rejects.toThrow('Interactive grant');
    } finally {await f.close();}
  });

  it('admits each negotiated UI step once and records an admitted result after revocation without continuing', async()=>{
    const f=await fixture();
    try {
      await f.select('interactive');
      const original=f.sessionRequest().headers['x-thatcampus-assistant-policy'];
      const context=await f.http.uiCapabilities(f.sessionRequest(),f.thread,{origin:workspaceOrigin});
      const v2=(input:unknown, historical=false)=>{
        const base=f.sessionRequest(input);
        return {...base, headers:{...base.headers,'x-thatcampus-ui-capabilities':'2',
          ...(historical?{'x-thatcampus-assistant-policy':original}:{})}};
      };
      const issue=async()=>{
        complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
        const {run_id}=await f.http.send(v2({question,client_id:randomUUID(),ui_capability_context:context}),f.thread);
        const command=await f.command(run_id);
        return { run_id, claim:{root_id:run_id,call_id:command.id},
          receipt:{root_id:run_id,result:{id:command.id,status:'applied',observation:observation(date,randomUUID())}} };
      };
      const stopped=await issue();
      await f.stop(stopped.run_id);
      await expect(f.http.admitWorkspaceUi(v2(stopped.claim),f.thread,stopped.run_id)).rejects.toThrow('stopped or already admitted');
      await expect(f.http.workspaceUiResult(v2(stopped.receipt),f.thread,stopped.run_id)).rejects.toThrow('no matching step admission');
      const current=await issue();
      await expect(f.http.workspaceUiResult(f.sessionRequest(current.receipt),f.thread,current.run_id)).rejects.toThrow('original control protocol');
      const claims=await Promise.allSettled([
        f.http.admitWorkspaceUi(v2(current.claim),f.thread,current.run_id),
        f.http.admitWorkspaceUi(v2(current.claim),f.thread,current.run_id),
      ]);
      expect(claims.filter(result=>result.status==='fulfilled')).toEqual([{status:'fulfilled',value:{admitted:true}}]);
      await f.select('read_only');
      expect(await f.http.workspaceUiResult(v2(current.receipt,true),f.thread,current.run_id)).toEqual({next_run_id:null});
      expect(await f.http.workspaceUiResult(v2(current.receipt,true),f.thread,current.run_id)).toEqual({next_run_id:null});
      expect(await f.count()).toBe(2);
      const stored=(await sql<{receipt:string;claimed:boolean}>`SELECT result->'entries'->0->'receipt'->>'status' AS receipt,
        (result->'entries'->0->>'claimed')::boolean AS claimed FROM agent_tool_steps WHERE id=${current.run_id}::uuid`.execute(db)).rows[0];
      expect(stored).toMatchObject({claimed:true,receipt:'applied'});
    } finally { await f.close(); }
  });

  it('keeps Chat API-only and rejects implicit legacy workspace activation', async()=>{
    const f=await fixture(true);
    const read={text:'',calls:[{id:'read',name:'scheduled_activities',arguments:{date}}]};
    complete.mockResolvedValueOnce(read).mockResolvedValueOnce({text:'No scheduled sessions were found.',calls:[]});
    try {
      const {run_id:run}=await f.http.send(f.sessionRequest({question:`What is on the timetable on ${date}?`,
        client_id:randomUUID(),ui_context:{screen:'workspace',tools:['open_timetable']}}),f.thread);
      expect((await f.packet(run)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const tools=complete.mock.calls[0]?.[1] as {name:string}[];
      expect(tools.some(tool=>tool.name==='scheduled_activities')).toBe(true);
      expect(tools.some(tool=>tool.name==='workspace_ui'||tool.name==='open_timetable')).toBe(false);
      expect(f.dispatch).toHaveBeenCalled();
      expect(f.dispatch.mock.calls.every(([capability])=>capability.name==='scheduled_activities')).toBe(true);
    } finally { await f.close(); }
  });

  it('blocks forged effects, memory and workspace calls in Read-only while allowing owning reads', async()=>{
    const f=await fixture(true);
    const attempts=['manage_user_memory','read_notification','workspace_ui'];
    for (const name of attempts) complete.mockResolvedValueOnce({text:'',calls:[{id:name,name,arguments:{}}]});
    complete.mockResolvedValueOnce({text:'',calls:[{id:'read',name:'scheduled_activities',arguments:{date}}]})
      .mockResolvedValueOnce({text:'The timetable is empty.',calls:[]});
    try {
      await f.select('read_only','split');
      const run=await f.send(`Check the timetable for ${date}.`);
      const events=(await f.packet(run)).events;
      expect(events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      expect(await f.actionCount()).toBe(0);
      expect(f.dispatch).toHaveBeenCalled();
      expect(f.dispatch.mock.calls.every(([capability])=>capability.name==='scheduled_activities')).toBe(true);
      const tools=complete.mock.calls[0]?.[1] as {name:string}[];
      expect(tools.some(tool=>attempts.includes(tool.name))).toBe(false);
    } finally { await f.close(); }
  });

  it('retains exact Chat approval and prevents confirming the same pending effect after a downgrade', async()=>{
    const f=await fixture(true);
    const notification=randomUUID();
    f.dispatch.mockImplementation(cap=>{
      if (cap.name==='notifications') return Promise.resolve({results:[{id:notification,title:'Fixture notice'}]});
      return Promise.reject(new Error('The fixture received an unexpected product effect'));
    });
    complete.mockResolvedValueOnce({text:'',calls:[{id:'read',name:'notifications',arguments:{}}]})
      .mockResolvedValueOnce({text:'',calls:[{id:'prepare',name:'read_notification',arguments:{record_id:notification}}]});
    try {
      await f.select('chat','fullscreen');
      const run=await f.send('Mark this notification as read.');
      await vi.waitFor(async()=>{
        const actions=(await sql<{id:string;status:string}>`SELECT id,status FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows;
        expect(actions[0]?.status).toBe('pending');
      });
      const old=f.sessionRequest({decision:'confirm'});
      const action=(await sql<{id:string}>`SELECT id FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows[0]!;
      await f.select('read_only','split');
      expect(await f.http.decide(old,f.thread,action.id)).toMatchObject({status:'rejected'});
      expect(f.dispatch.mock.calls.map(([cap])=>cap.name)).toEqual(['notifications']);
    } finally { await f.close(); }
  });

  async function reportReviewFixture() {
    const f = await fixture(false,false,false,true);
    const batchId = randomUUID(), note = 'Checked the complete release.', revision = 7;
    const href = `/areas/reports/remarks?batch=${batchId}`;
    const basis = { batch:{ id:batchId, revision, status:'draft', review_mode:'independent', generated_by:randomUUID() },
      students:[{ outcome:'complete' }] };
    const attempt = { text:'', calls:[{ id:'report-review', name:'review_report_cards', arguments:{ record_id:batchId, note:`  ${note}  ` } }] };
    const discover = { text:'', calls:[{ id:'find-reports', name:'find_tools', arguments:{ query:'review a draft report release' } }] };
    let status = basis.batch.status;
    const productEffects = vi.fn();
    f.dispatch.mockImplementation((capability,input,scope,_credentials,actionId) => {
      if (capability.name === 'report_release' || capability.name === 'workspace_report_releases') {
        return Promise.resolve({ ...basis, batch:{ ...basis.batch, status } });
      }
      if (capability.name === 'review_report_cards' && actionId) {
        productEffects(capability.request?.(input,scope,actionId));
        status = 'reviewed';
        return Promise.resolve({ id:batchId, revision:revision+1, status });
      }
      throw new Error('Unexpected report fixture capability');
    });
    const ask = () => f.send('Review the draft report release with the supplied verification note.');
    const stage = async () => {
      await f.select('chat','fullscreen');
      complete.mockResolvedValueOnce(discover).mockResolvedValueOnce(attempt);
      const run = await ask();
      const action = await vi.waitFor(async () => {
        const [row] = (await sql<{id:string;status:string;capability:string;effect_class:string;control_mode:string;basis_step_id:string;input:unknown}>`
          SELECT id,status,capability,effect_class,control_mode,basis_step_id,input FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows;
        expect(row?.status).toBe('pending');
        return row!;
      });
      return { run, action };
    };
    return { ...f, batchId, note, revision, href, basis, attempt, discover, ask, stage, productEffects, reportStatus:()=>status };
  }

  it('rechecks the canonical repair intake projection before Chat approval dispatch', async () => {
    const f=await fixture();
    const handler={id:randomUUID(),label:'Synthetic campus handler'};
    const fields={location_note:'North workshop',problem:'Door closer is loose'};
    let intakeRevision=7;
    let settingsReads=0;
    const writes=vi.fn();
    f.dispatch.mockImplementation((cap,input,scope,_credentials,actionId)=>{
      if (cap.name==='facilities_report_route') return Promise.resolve({configured:true,revision:intakeRevision,handler,
        can_manage:true,decoration_only_value:++settingsReads});
      if (cap.name==='report_repair' && actionId) {
        writes(cap.request?.(input,scope,actionId));
        return Promise.resolve({id:actionId,state:'reported',revision:1});
      }
      throw new Error('Unexpected Facilities fixture capability');
    });
    const stage=async()=>{
      complete.mockResolvedValueOnce({text:'',calls:[{id:'find-repair',name:'find_tools',arguments:{query:'repair report'}}]})
        .mockResolvedValueOnce({text:'',calls:[{id:'review-repair',name:'report_repair',arguments:fields}]});
      const run=await f.send('Prepare a repair report for my exact location and problem.');
      return vi.waitFor(async()=>{
        const action=(await sql<{id:string;status:string}>`SELECT id,status FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows[0];
        expect(action?.status).toBe('pending');
        return action!;
      });
    };
    try {
      await f.select('chat','fullscreen');
      const first=await stage();
      const decide=(id:string)=>f.http.decide(f.sessionRequest({decision:'confirm'}),f.thread,id);
      const receipt=await decide(first.id);
      expect(receipt).toMatchObject({status:'succeeded',receipt:{result:{id:first.id,state:'reported',revision:1}}});
      await expect(decide(first.id)).resolves.toEqual(receipt);
      expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({body:expect.objectContaining({...fields,
        expected_intake_revision:7,command_id:first.id})}));
      const stale=await stage();
      intakeRevision=8;
      await expect(decide(stale.id)).resolves.toMatchObject({status:'stale'});
      expect(writes).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it('uses an exact owning Chat report review with the workspace unopened', async () => {
    const f = await reportReviewFixture();
    try {
      const { run, action } = await f.stage();
      expect(action).toMatchObject({ capability:'review_report_cards', effect_class:'consequential', control_mode:'approval',
        input:{ id:f.batchId, basis_id:action.basis_step_id, body:{ expected_revision:f.revision, note:f.note } } });
      const source = (await sql<{capability:string;input:unknown;result:unknown}>`SELECT capability,input,result FROM agent_tool_steps
        WHERE id=${action.basis_step_id}::uuid AND run_id=${run}::uuid`.execute(db)).rows[0];
      expect(source).toEqual({ capability:'report_release', input:{ id:f.batchId }, result:f.basis });
      const before = await f.packet(run);
      expect(before.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const advertised = complete.mock.calls.flatMap(([,tools])=>(tools as {name:string}[]).map(tool=>tool.name));
      expect(advertised).toContain('review_report_cards');
      expect(advertised).not.toContain('workspace_ui');
      expect(advertised).not.toContain('workspace_ui_v2');
      expect(f.productEffects).not.toHaveBeenCalled();
      const decide = () => f.http.decide(f.sessionRequest({decision:'confirm'}),f.thread,action.id);
      const result = await decide();
      expect(result).toMatchObject({ status:'succeeded', receipt:{ href:f.href, result:{ id:f.batchId, status:'reviewed', revision:f.revision+1 } } });
      await expect(decide()).resolves.toEqual(result);
      expect(f.productEffects).toHaveBeenCalledExactlyOnceWith({ method:'POST',
        path:`/schools/${f.user.active_school_id}/academic-reports/batches/${f.batchId}/actions/review`,
        body:{ expected_revision:f.revision, note:f.note, idempotency_key:action.id } });
      expect(f.reportStatus()).toBe('reviewed');
    } finally { await f.close(); }
  });

  it('retains Read-only after downgrade and blocks both forged report proposals and stale confirmation', async () => {
    const f = await reportReviewFixture();
    try {
      const { action } = await f.stage();
      const before = f.sessionRequest({decision:'confirm'});
      await f.select('read_only','split');
      await expect(f.http.decide(before,f.thread,action.id)).resolves.toMatchObject({status:'rejected'});
      await expect(f.http.decide(f.sessionRequest({decision:'confirm'}),f.thread,action.id)).resolves.toMatchObject({status:'rejected'});
      complete.mockClear();
      complete.mockResolvedValueOnce(f.discover).mockResolvedValueOnce(f.attempt)
        .mockResolvedValueOnce({ text:'I can inspect this release in Read-only.', calls:[] });
      await f.packet(await f.ask());
      const advertised = complete.mock.calls.flatMap(([,tools])=>(tools as {name:string}[]).map(tool=>tool.name));
      expect(advertised).not.toContain('review_report_cards');
      expect(await f.actionCount()).toBe(1);
      expect(f.productEffects).not.toHaveBeenCalled();
      expect(f.reportStatus()).toBe('draft');
    } finally { await f.close(); }
  });

  it('transitions a retired pending report command to a retained stale receipt without dispatch on retry', async () => {
    const f = await reportReviewFixture();
    try {
      const { run, action } = await f.stage();
      // Reconstruct a pending review persisted before this catalogue removed the retired endpoint.
      await sql`UPDATE agent_actions SET capability='approve_report_cards' WHERE id=${action.id}::uuid`.execute(db);
      const callsBefore = f.dispatch.mock.calls.length;
      const restored = await f.restart();
      const decide = () => restored.decide(f.sessionRequest({decision:'confirm'}),f.thread,action.id);
      const result = await decide();
      expect(result).toEqual({ status:'stale', receipt:{ message:'This older report proposal is unavailable. Ask for a current release action.' } });
      await expect(decide()).resolves.toEqual(result);
      const row = (await sql<{status:string;progress:string}>`SELECT status,progress FROM agent_runs WHERE id=${run}::uuid`.execute(db)).rows[0];
      expect(row).toEqual({ status:'completed',progress:'Action unavailable' });
      expect(f.dispatch).toHaveBeenCalledTimes(callsBefore);
      expect(f.productEffects).not.toHaveBeenCalled();
      expect(f.reportStatus()).toBe('draft');
    } finally { await f.close(); }
  });

  it.each(['3','5'] as const)('offers the negotiated v%s Interactive report note before the exact human review and retains receipt retries', async (version) => {
    const f = await reportReviewFixture();
    try {
      const client = await receiptProtocol(f,version);
      expect(client.context.reviewRequests).toBe(version);
      await expect(f.http.uiCapabilities(f.sessionRequest(),f.thread,{ origin:workspaceOrigin,step_receipts:'2',review_requests:'3' }))
        .rejects.toThrow(/does not support report release review/i);
      const repairVersion = { origin:workspaceOrigin,step_receipts:'2',review_requests:'4' };
      const original = client.requestV2();
      const reportClient = { ...original, headers:{...original.headers,'x-thatcampus-ui-repair-review':undefined} };
      await expect(f.http.uiCapabilities(reportClient,f.thread,repairVersion)).rejects.toThrow(/does not support repair report review/i);
      const repairClient = { ...reportClient, headers:{ ...reportClient.headers,'x-thatcampus-ui-repair-review':'1' } };
      await expect(f.http.uiCapabilities(repairClient,f.thread,repairVersion)).resolves.toMatchObject({reviewRequests:'4'});
      const assignmentVersion = { ...repairVersion,review_requests:'5' };
      const clientWithoutAssignment = { ...repairClient,headers:{ ...repairClient.headers,'x-thatcampus-ui-assignment-work':undefined } };
      await expect(f.http.uiCapabilities(clientWithoutAssignment,f.thread,assignmentVersion)).rejects.toThrow(/does not support Assignment work/i);
      const feature = 'reports.remarks';
      const owner = { ...client.owner('shell'),definition:{ id:'report-staff-releases',revision:1,variant:'releases' } };
      const draft = { id:'release-review-note',kind:'text' as const,label:'Required review or publication note',enabled:true };
      const review = { id:'review-report-release',kind:'button' as const,label:'Review batch',enabled:true };
      const nextAct = (controlId: string, value?: string) => (messages: AgentProviders.ModelMessage[]) => {
        const previous = messages.findLast(message => message.content.startsWith('Result from the app for the previous interface step'));
        const { latestResult } = JSON.parse(previous?.content.split('\n')[1] ?? '{}') as { latestResult?: { observation:{ revision:string } } };
        return call(controlId,{ operation:'act',feature,controlId,observationRevision:latestResult?.observation.revision,
          ...(value===undefined ? {} : { value }) });
      };
      async function accept(root: string, run: string, step: UiCapabilityCommand, from: UiCapabilitySource, prepared = false) {
        const nextSource = client.source(owner);
        const after = { id:nextSource.observationId,revision:nextSource.revision,observedAt:nextSource.observedAt,owner,
          readiness:'ready' as const,values:prepared ? { [draft.id]:{ kind:'matches_requested_value' as const,matches:true } } : {} };
        const workspace = { feature,href:f.href,title:'Report release',revision:after.revision,controls:[draft,...(prepared ? [review] : [])] };
        const result = await client.acknowledge(run,{ root_id:root,workspace,
          receipt:{ ...client.basis(run,step,from),status:'verified',execution:'finished',verification:'passed',after } });
        expect(result.next_run_id).toBeTruthy();
        return { run:result.next_run_id!,source:nextSource };
      }
      complete.mockImplementationOnce((messages: AgentProviders.ModelMessage[]) => {
        expect(messages[0]?.content).toContain('Review does not publish reports.');
        return call('search-reports',{ operation:'search',query:'reports & remarks report release' });
      }).mockImplementationOnce((messages: AgentProviders.ModelMessage[]) => {
        const discovery = messages.findLast(message=>message.role==='tool');
        expect(discovery?.content).toContain(draft.id);
        expect(discovery?.content).toContain(review.id);
        return call('inspect-report',{ operation:'inspect',feature });
      });
      const root = await client.send(`Review the visible report release with this exact note: ${f.note}`);
      const first = client.source(owner);
      const inspect = await client.packet(root);
      expect(inspect.command).toMatchObject({ kind:'inspect',feature });
      await client.claim(root,root,inspect,first);
      complete.mockImplementationOnce(nextAct(draft.id,f.note));
      const inspected = await accept(root,root,inspect,first);
      const noteStep = await client.packet(inspected.run);
      expect(noteStep.command).toMatchObject({ kind:'act',controlId:draft.id,value:f.note });
      const older = { ...original,headers:{ ...original.headers,'x-thatcampus-ui-report-review':undefined } };
      expect((await f.http.runEvents(older,f.thread,inspected.run)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      await expect(f.http.admitWorkspaceUi({ ...older,body:{ root_id:root,call_id:noteStep.command.id,source:inspected.source } },
        f.thread,inspected.run)).rejects.toThrow();
      await client.claim(root,inspected.run,noteStep,inspected.source);
      complete.mockImplementationOnce(nextAct(review.id));
      const named = await accept(root,inspected.run,noteStep,inspected.source,true);
      const reviewStep = await client.packet(named.run);
      expect(reviewStep.command).toMatchObject({ kind:'act',controlId:review.id });
      const admitted = await client.claim(root,named.run,reviewStep,named.source) as { review?:{ actionId:string } };
      expect(admitted.review).toMatchObject({ kind:'report_release_review',batchId:f.batchId,expectedRevision:f.revision,note:f.note });
      expect(await f.actionCount()).toBe(0);
      const paused = { root_id:root,receipt:{ ...client.basis(named.run,reviewStep,named.source),
        status:'awaiting_input',execution:'not_started',verification:'inconclusive' } };
      await expect(client.acknowledge(named.run,paused)).resolves.toEqual({ next_run_id:null,review_staged:true });
      await expect(client.acknowledge(named.run,paused)).resolves.toEqual({ next_run_id:null,review_staged:true });
      expect(await f.actionCount()).toBe(1);
      expect(await f.count()).toBe(3);
      await expect(f.http.decide(client.requestV2({decision:'confirm'}),f.thread,admitted.review!.actionId)).rejects.toThrow(/workspace screen/i);
      expect(f.productEffects).not.toHaveBeenCalled();
      expect(f.reportStatus()).toBe('draft');
    } finally { await f.close(); }
  });

  it('preserves the full verified Facilities text and exact pending review on v5 clients', async () => {
    const f = await fixture(false,false,false,false,true);
    const intakeRevision = 7;
    const handler = {id:randomUUID(),label:'Synthetic campus handler'};
    const location = 'North workshop';
    const problem = 'The workshop door closer has separated from its mounting. The door closes unevenly during ordinary use, and the loose mount is visible on the inside of the frame. Please inspect the mounting plate and the closer arm before returning the door to service.';
    expect(problem.length).toBeGreaterThan(180);
    f.dispatch.mockImplementation(capability => {
      if (capability.name !== 'facilities_report_route') throw new Error('The review must only read current repair intake.');
      return Promise.resolve({configured:true,revision:intakeRevision,handler});
    });
    try {
      const client = await receiptProtocol(f,'5');
      const feature = 'facilities.repairs';
      const href = '/areas/facilities?action=report';
      const owner = { ...client.owner('shell'),definition:{id:'facilities-repairs',revision:1,variant:'repairs-and-unsent-report'} };
      const locationField = {id:'repair-location',kind:'text' as const,label:'Repair location',enabled:true};
      const problemField = {id:'repair-problem',kind:'text' as const,label:'Repair description',enabled:true};
      const review = {id:'review-repair-report',kind:'button' as const,label:'Review repair report',enabled:true};
      const nextAct = (controlId: string, value?: string) => (messages: AgentProviders.ModelMessage[]) => {
        const previous = messages.findLast(message=>message.content.startsWith('Result from the app for the previous interface step'));
        const { latestResult } = JSON.parse(previous?.content.split('\n')[1] ?? '{}') as {latestResult:{observation:{revision:string}}};
        return call(controlId,{operation:'act',feature,controlId,observationRevision:latestResult.observation.revision,
          ...(value===undefined ? {} : {value})});
      };
      complete.mockImplementationOnce((messages: AgentProviders.ModelMessage[]) => {
        expect(messages[0]?.content).toContain('When the exact Send report review is available');
        return call('find-repairs',{operation:'search',query:'repair report maintenance'});
      }).mockImplementationOnce((messages: AgentProviders.ModelMessage[]) => {
        const discovery = messages.findLast(message=>message.role==='tool');
        expect(discovery?.content).toContain(locationField.id);
        expect(discovery?.content).toContain(problemField.id);
        expect(discovery?.content).toContain(review.id);
        return call('inspect-repair',{operation:'inspect',feature});
      });
      const root = await client.send(`Prepare my repair report for ${location}. Use this exact problem: ${problem}`);
      async function verify(run: string, step: UiCapabilityCommand, from: UiCapabilitySource, changed?: string) {
        await client.claim(root,run,step,from);
        const source = client.source(owner);
        const after = {owner,id:source.observationId,revision:source.revision,observedAt:source.observedAt,readiness:'ready' as const,
          values:changed ? {[changed]:{kind:'matches_requested_value' as const,matches:true}} : {}};
        const workspace = {feature,href,title:'Repair report',revision:source.revision,
          controls:[locationField,problemField,...(changed===problemField.id ? [review] : [])]};
        const result = await client.acknowledge(run,{root_id:root,workspace,receipt:{
          ...client.basis(run,step,from),status:'verified',execution:'finished',verification:'passed',after}});
        expect(result.next_run_id).toBeTruthy();
        return {run:result.next_run_id!,source};
      }
      const inspect = await client.packet(root);
      complete.mockImplementationOnce(nextAct(locationField.id,location));
      const inspected = await verify(root,inspect,client.source(owner));
      const locationStep = await client.packet(inspected.run);
      complete.mockImplementationOnce(nextAct(problemField.id,problem));
      const located = await verify(inspected.run,locationStep,inspected.source,locationField.id);
      const problemStep = await client.packet(located.run);
      expect(problemStep.command).toMatchObject({kind:'act',controlId:problemField.id,value:problem});
      complete.mockImplementationOnce(nextAct(review.id));
      const described = await verify(located.run,problemStep,located.source,problemField.id);
      const reviewStep = await client.packet(described.run);
      const admission = await client.claim(root,described.run,reviewStep,described.source);
      expect(admission.review).toMatchObject({kind:'facilities_report',intakeRevision,location,problem});
      await expect(client.acknowledge(described.run,{root_id:root,receipt:{...client.basis(described.run,reviewStep,described.source),
        status:'awaiting_input',execution:'not_started',verification:'inconclusive'}})).resolves.toEqual({next_run_id:null,review_staged:true});
      expect(await f.actionCount()).toBe(1);
      expect(f.dispatch.mock.calls.map(([capability])=>capability.name)).not.toContain('report_repair');
    } finally { await f.close(); }
  });

  it('preserves the result of an already-applied UI step after switching out of Interactive', async()=>{
    const f=await fixture();
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
    try {
      const root=await f.send(), command=await f.command(root);
      const old=f.sessionRequest();
      await f.select('chat','fullscreen');
      expect((await f.http.runEvents(old,f.thread,root)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const body={root_id:root,result:{id:command.id,status:'applied',observation:observation(date,randomUUID())}};
      await expect(f.http.workspaceUiResult({...old,body},f.thread,root)).resolves.toEqual({next_run_id:null});
      expect(await f.count()).toBe(1);
      const journal=(await sql<{ receipt:string }>`SELECT result->'entries'->0->'receipt'->>'status' AS receipt FROM agent_tool_steps
        WHERE id=${root}::uuid`.execute(db)).rows[0];
      expect(journal?.receipt).toBe('applied');
    } finally { await f.close(); }
  });

  it('loads exact permitted UI contributions from general discovery for the same Interactive run', async () => {
    const f=await fixture();
    complete.mockResolvedValueOnce({text:'',calls:[{id:'discover',name:'find_tools',arguments:{query:'timetable'}}]})
      .mockResolvedValueOnce(open());
    try {
      const root=await f.send();
      expect(await f.command(root)).toMatchObject({kind:'open',feature,href:`${timetable}?date=${date}`});
      const messages=complete.mock.calls[1]?.[0] as {role:string;content:string}[];
      const discovery=messages.find(message=>message.role==='tool'&&message.content.includes('"requires_navigation"'));
      expect(discovery?.content).toContain(feature);
    } finally { await f.close(); }
  });

  it('discovers and opens a feature, then automatically acts on the correlated fresh observation',async()=>{
    const f=await fixture(), revision=randomUUID(), changed=randomUUID();
    const act=(observationRevision:string,id:string)=>call(id,{operation:'act',feature,observationRevision,controlId:'next-day'});
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open())
      .mockResolvedValueOnce(act(randomUUID(),'stale')).mockResolvedValueOnce(act(revision,'advance'))
      .mockResolvedValueOnce({text:finalAnswer,calls:[]});
    try {
      const root=await f.send();
      const opening=await f.command(root);
      expect(opening).toEqual({id:expect.any(String),kind:'open',feature,href:`${timetable}?date=${date}`});
      const scopedTools=complete.mock.calls[0]?.[1] as {name:string}[];
      expect(scopedTools.filter(tool=>tool.name==='workspace_ui')).toHaveLength(1);
      const found=complete.mock.calls[1]?.[0] as {role:string;content:string}[];
      expect(found.some(message=>message.role==='tool'&&message.content.includes(feature))).toBe(true);

      const body={root_id:root,result:{id:opening.id,status:'applied',observation:observation(date,revision)}};
      const sameUserDifferentTab=await f.http.runEvents(f.sessionRequest({},randomUUID()),f.thread,root);
      expect(sameUserDifferentTab.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      await expect(f.http.runEvents({ ...f.sessionRequest(), executionEnvironmentView: { mode:'simulation' } } as AuthenticatedRequest,f.thread,root)).rejects.toThrow('Simulation');
      await expect(f.http.workspaceUiResult(f.sessionRequest(body,randomUUID()),f.thread,root)).rejects.toThrow('could not be found');
      await expect(f.http.runEvents(request(f.other,{},f.binding),f.thread,root)).rejects.toThrow('Conversation not found');
      await expect(f.http.workspaceUiResult(request(f.other,body,f.binding),f.thread,root)).rejects.toThrow('Conversation not found');
      const {id:otherThread}=await f.http.create(request(f.user,{portal:'principal'}));
      await expect(f.http.workspaceUiResult(f.sessionRequest(body),otherThread,root)).rejects.toThrow('Request not found');
      await expect(f.receipt(root,{...body,result:{...body.result,observation:observation(nextDate,revision)}})).rejects.toThrow('did not match');
      expect(await f.count()).toBe(1);

      const [first,retry]=await Promise.all([f.receipt(root,body),f.receipt(root,body)]);
      expect(first.next_run_id).toEqual(expect.any(String));
      expect(retry).toEqual(first);
      const acting=await f.command(first.next_run_id!);
      expect(acting).toEqual({id:expect.any(String),kind:'act',feature,observationRevision:revision,controlId:'next-day'});
      const followup=complete.mock.calls[2]?.[0] as {content:string}[];
      expect(followup.some(message=>message.content.includes('Result from the app')&&message.content.includes(revision))).toBe(true);
      const correction=complete.mock.calls[3]?.[0] as {role:string;content:string}[];
      expect(correction.some(message=>message.role==='tool'&&message.content.includes('Inspect the current screen'))).toBe(true);
      await expect(f.receipt(root,{...body,result:{...body.result,status:'blocked'}})).rejects.toThrow('different result');

      const last=await f.receipt(first.next_run_id!,{root_id:root,result:{id:acting.id,status:'applied',observation:observation(nextDate,changed)}});
      expect(last.next_run_id).toEqual(expect.any(String));
      const response=await f.packet(last.next_run_id!);
      expect(response.events).toContainEqual({type:'TEXT_MESSAGE_CONTENT',messageId:`${last.next_run_id}:assistant`,delta:finalAnswer});
      expect(response.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const observed=complete.mock.lastCall?.[0] as {content:string}[];
      expect(observed.some(message=>message.content.includes('Result from the app')&&message.content.includes(changed))).toBe(true);
      expect(observed.some(message => message.content.includes('"kind":"act"') &&
        message.content.includes('"controlId":"next-day"') && message.content.includes('"status":"applied"'))).toBe(true);
      expect(complete).toHaveBeenCalledTimes(5);
      expect(await f.count()).toBe(3);
      expect(await f.actionCount()).toBe(0);
      expect(f.dispatch.mock.calls.some(([capability,input])=>capability.name==='scheduled_activities'&&Object.hasOwn(input as object,'date'))).toBe(true);
      expect(f.dispatch.mock.calls.every(([capability])=>capability.kind==='read')).toBe(true);
    } finally {await f.close();}
  });

  it('opens a manifest-only destination without accepting mounted data or granting interaction',async()=>{
    const f=await fixture(true);
    const destination = '/areas/timetable';
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(call('open-area',{operation:'open',feature:'timetable'}))
      .mockResolvedValueOnce({text:'Timetable opened.',calls:[]});
    try {
      const root=await f.send('Open the Timetable area in the workspace.');
      const command=await f.command(root);
      expect(command).toMatchObject({ feature:'timetable',kind:'open',href:destination });
      const observation={feature:'timetable',href:destination,title:'Timetable',revision:randomUUID(),controls:[]};
      const result={id:command.id,status:'applied',observation};
      await expect(f.receipt(root,{root_id:root,result:{...result,observation:{...observation,summary:'Unverified screen content'}}}))
        .rejects.toThrow('did not match');
      const accepted=await f.receipt(root,{root_id:root,result});
      expect(accepted.next_run_id).toEqual(expect.any(String));
      await f.packet(accepted.next_run_id!);
      expect(f.dispatch).not.toHaveBeenCalled();
      expect(await f.actionCount()).toBe(0);
    } finally { await f.close(); }
  });

  it('stops the automatic continuation while its model call is in flight',async()=>{
    const f=await fixture(), reached=deferred(), release=deferred(), revision=randomUUID();
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open()).mockImplementationOnce(async()=>{
      reached.resolve();
      await release.promise;
      return call('late',{operation:'act',feature,observationRevision:revision,controlId:'next-day'});
    });
    try {
      const root=await f.send(), opening=await f.command(root);
      const body={root_id:root,result:{id:opening.id,status:'applied',observation:observation(date,revision)}};
      const {next_run_id:next}=await f.receipt(root,body);
      await Promise.race([reached.promise,f.packet(next!).then(()=>{throw new Error('The continuation ended before reaching the model');})]);
      await expect(f.stop(root)).resolves.toMatchObject({cancelled:true,outcome:'prevented',stopped:true});
      release.resolve();
      const {events}=await f.packet(next!);
      expect(events.at(-1)).toMatchObject({outcome:{type:'cancelled'}});
      expect(events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      expect(await f.receipt(root,body)).toEqual({next_run_id:null});
      expect(await f.count()).toBe(2);
      expect(await f.actionCount()).toBe(0);
      expect(f.dispatch.mock.calls.every(([capability])=>capability.kind==='read')).toBe(true);
    } finally {release.resolve();await f.close();}
  });

  it('withdraws an issued control and blocks continuation when workspace permission is revoked',async()=>{
    const f=await fixture();
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
    try {
      const root=await f.send(), opening=await f.command(root);
      f.revoke();
      const revoked=await f.events(root);
      expect(revoked.events).toContainEqual({type:'STATE_SNAPSHOT',snapshot:{status:'completed',progress:'App control unavailable'}});
      expect(revoked.events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      const result=await f.receipt(root,{root_id:root,result:{id:opening.id,status:'applied',observation:observation(date,randomUUID())}});
      expect(result).toEqual({next_run_id:null});
      expect(complete).toHaveBeenCalledTimes(2);
      expect(await f.count()).toBe(1);
      expect(await f.actionCount()).toBe(0);
      expect(f.dispatch).not.toHaveBeenCalled();
    } finally {await f.close();}
  });

  it('permanently withdraws a waiting app command across a Pro off/on cycle',async()=>{
    const f=await fixture();
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
    try {
      const root=await f.send(), opening=await f.command(root);
      await expect(f.pro(false)).resolves.toMatchObject({enabled:false});
      await expect(f.events(root)).rejects.toThrow('Pro features');
      await expect(f.pro(true)).resolves.toMatchObject({enabled:true});
      expect((await f.events(root)).events).toContainEqual({type:'STATE_SNAPSHOT',snapshot:{status:'completed',progress:'Stopped'}});
      const body={root_id:root,result:{id:opening.id,status:'applied',observation:observation(date,randomUUID())}};
      await expect(f.receipt(root,body)).resolves.toEqual({next_run_id:null});
      expect(complete).toHaveBeenCalledTimes(2);
      expect(await f.count()).toBe(1);
    } finally {await f.close();}
  });

  it('withdraws legacy Timetable controls from replacement sessions and after Pro is re-enabled',async()=>{
    const f=await fixture();
    try {
      await f.select('interactive');
      const requestBody={question:`Show my schedule for ${date}`,client_id:randomUUID(),
        ui_context:{screen:'workspace',tools:['open_timetable']}};
      const {run_id:run}=await f.http.send(f.sessionRequest(requestBody),f.thread);
      expect((await f.packet(run)).events.some(event=>event.type==='TOOL_CALL_START'&&event.toolCallName==='open_timetable')).toBe(true);
      const other=await f.freshSession();
      expect((await f.http.runEvents(f.sessionRequest({},f.binding,other.hash),f.thread,run)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      await f.pro(false);
      await f.pro(true);
      expect((await f.events(run)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);
      expect(await f.actionCount()).toBe(0);
    } finally { await f.close(); }
  });

  it.each(['logout','revoke others'] as const)('withdraws the exact originating session after %s',async operation=>{
    const f=await fixture();
    complete.mockResolvedValueOnce(search()).mockResolvedValueOnce(open());
    try {
      const root=await f.send(), opening=await f.command(root);
      const replacement=await f.freshSession();
      const replacementRequest=f.sessionRequest({},f.binding,replacement.hash);
      expect((await f.http.runEvents(replacementRequest,f.thread,root)).events.some(event=>event.type==='TOOL_CALL_START')).toBe(false);

      if (operation==='logout') await f.auth.logout(f.session.hash);
      else await f.auth.revokeOtherSessions(f.user,replacement.hash);
      expect(await f.auth.resolveSession(f.session.token)).toBeNull();
      expect((await f.auth.resolveSession(replacement.token))?.user.id).toBe(f.user.id);

      expect((await f.events(root)).events).toContainEqual({type:'STATE_SNAPSHOT',snapshot:{status:'completed',progress:'Stopped'}});
      const body={root_id:root,result:{id:opening.id,status:'applied',observation:observation(date,randomUUID())}};
      await expect(f.receipt(root,body)).resolves.toEqual({next_run_id:null});
      await expect(f.http.workspaceUiResult(f.sessionRequest(body,f.binding,replacement.hash),f.thread,root)).rejects.toThrow('could not be found');
      await expect(f.send()).rejects.toThrow('session has expired');
      expect(complete).toHaveBeenCalledTimes(2);
      expect(await f.count()).toBe(1);
    } finally {await f.close();}
  });
});
