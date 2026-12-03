import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { CAPABILITIES } from '../src/agent/catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { ChatController } from '../src/chat/chat.controller.js';
import { ChatModelBridgeService } from '../src/chat/chat-model-bridge.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { SimulationBranchDriver, createSimulationBranch } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import type { Database } from '../src/database/types.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { MatrixChatService } from '../src/chat/matrix/matrix-chat.service.js';
import type { MatrixTransportService } from '../src/chat/matrix/matrix-transport.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { NoticesController } from '../src/notices/notices.controller.js';
import { NoticesService } from '../src/notices/notices.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({complete:vi.fn<Providers.AgentModel['complete']>()}));
vi.mock('../src/agent/providers.js', async importOriginal => ({ ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({provider:'ollama', model:'communications-parity-fixture', complete}) }));
const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const disabledMatrix = { deliveryForMessages: () => Promise.resolve(new Map()) } as unknown as MatrixTransportService;
const call = (name:string,args:Record<string,unknown>):Providers.ModelReply => ({text:'',calls:[{id:name,name,arguments:args}]});
const answer = (text:string):Providers.ModelReply => ({text,calls:[]});
const sendText = 'Synthetic reminder about the fixture studio.';
const originalText = 'Synthetic starting conversation note.';

describe('Communication capability projections', () => {
  const schoolId=randomUUID(),actorId=randomUUID();
  const scope={schoolId,userId:actorId,portal:'principal' as const,studentId:null,permissions:[],timezone:'UTC'};
  it('reads group recipients using the owner group purpose and keeps Work restricted routes out of results', () => {
    const recipients=CAPABILITIES.find(cap=>cap.name==='message_group_recipients')!;
    expect(recipients.request!({},scope)).toMatchObject({method:'GET',path:'/chat/recipients',query:{purpose:'group'}});
    const work=CAPABILITIES.find(cap=>cap.name==='my_work_queue')!;
    expect(work.request!({},scope)).toMatchObject({method:'GET',path:'/workspace',query:{projection_only:'1'}});
    const raw={context:{actor_user_id:actorId,institution_id:schoolId,environment:{kind:'live'}},freshness:{state:'current'},work:{items:[
      {id:'work-resource',title:'Synthetic lending task',kind:'task',href:'/areas/resources?loan_id=record',urgency:'normal',detail:'Not supplied to the model'},
      {id:'work-care',title:'Synthetic confidential title',kind:'request',href:'/areas/care/concerns?section=message_reports',urgency:'critical'},
    ]}};
    const page=work.sourceProjection!(raw,{},scope);
    expect(page).toMatchObject({coverage:'partial',total_supported:1,results:[{title:'Synthetic lending task'}]});
    expect(JSON.stringify(page)).not.toMatch(/confidential|Not supplied|loan_id/);
  });
});

describe.skipIf(!isolated)('Communications through the Assistant and existing messaging owner', () => {
  let db:DatabaseService;
  beforeAll(() => {
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','communications-parity-fixture');
  });
  beforeEach(() => complete.mockReset());
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});

  async function fixture(options:{beforeSend?:()=>Promise<void>;beforePublish?:()=>Promise<void>}={}) {
    const data=await createClassPracticeFixture(db);
    const chat=new MatrixChatService(db,data.events,new ChatModelBridgeService(data.core),disabledMatrix);
    const owning=new ChatController(chat), actor=data.owner;
    const notices=new NoticesController(new NoticesService(db,data.events));
    const live=liveSessionExecutionEnvironment(data.schoolId), sessionHash=randomUUID(), now=new Date();
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',actor.id).execute();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:actor.id,active_school_id:data.schoolId,csrf_token:randomUUID(),
      created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+120_000),ip_hash:null}).execute();
    const request=(body:unknown={},user:AuthUser=actor)=>({body,authUser:user,host:'communications.fixture.example.test',protocol:'https',
      requestId:randomUUID(),ip:'127.0.0.1',cookies:{},headers:{},sessionHash,
      executionEnvironment:live.environment,executionEnvironmentView:live.view,isMultipart:()=>false}) as AuthenticatedRequest;
    const {id:conversation}=await owning.createConversation(request({school_id:data.schoolId,recipient_id:data.guardian.id,
      student_id:data.learner.id,title:'Synthetic studio conversation'}));
    const first=await owning.send(request({body:originalText,client_id:randomUUID()}),conversation);
    const post=vi.fn(), draftPost=vi.fn(), editDraft=vi.fn(), publishUpdate=vi.fn(), cancelUpdate=vi.fn();
    const dispatch:AgentGateway['dispatch']=async(capability,input,scope,credentials,actionId)=>{
      expect(credentials.actorId).toBe(actor.id);
      const operation=capability.request?.(input,scope,actionId);
      try {
        let result:unknown;
        if (operation?.method==='GET' && operation.path==='/chat/conversations') {
          const q=operation.query as Record<string,string|undefined>;
          result=await owning.conversations(request(),q.pagination,q.q,q.cursor,q.student_id);
        } else if (operation?.method==='GET' && operation.path===`/chat/conversations/${conversation}/messages`) {
          const q=operation.query as Record<string,string|undefined>;
          result=await owning.messages(request(),conversation,undefined,q.cursor,undefined,q.student_id);
        } else if (operation?.method==='GET' && operation.path===`/chat/conversations/${conversation}`) {
          const q=operation.query as Record<string,string|undefined>;
          result=await owning.conversation(request(),conversation,q.student_id,q.for_send,q.reply_to_id);
        } else if (operation?.method==='POST' && operation.path===`/chat/conversations/${conversation}/messages`) {
          post(operation.body);
          await options.beforeSend?.();
          result=await owning.send(request(operation.body),conversation);
        } else if (operation?.method==='GET' && operation.path==='/notices/references') {
          result=await notices.references(request(),operation.query as Record<string,string|undefined>);
        } else if (operation?.method==='GET' && operation.path==='/notices') {
          result=await notices.list(request(),operation.query as Record<string,string|undefined>);
        } else if (operation?.method==='GET' && operation.path.startsWith('/notices/') && operation.path.endsWith('/action-review')) {
          result=await notices.review(request(),operation.path.split('/')[2]!,operation.query as Record<string,string|undefined>);
        } else if (operation?.method==='GET' && operation.path.startsWith('/notices/')) {
          result=await notices.detail(request(),operation.path.slice('/notices/'.length),operation.query as Record<string,string|undefined>);
        } else if (operation?.method==='POST' && operation.path==='/notices') {
          draftPost(operation.body);
          result=await notices.create(request(),operation.body);
        } else if (operation?.method==='PATCH' && operation.path.startsWith('/notices/')) {
          editDraft(operation.body);
          result=await notices.update(request(),operation.path.split('/')[2]!,operation.body);
        } else if (operation?.method==='POST' && operation.path.startsWith('/notices/') && operation.path.endsWith('/publish')) {
          publishUpdate(operation.body);
          await options.beforePublish?.();
          result=await notices.publish(request(),operation.path.split('/')[2]!,operation.body);
        } else if (operation?.method==='POST' && operation.path.startsWith('/notices/') && operation.path.endsWith('/cancel')) {
          cancelUpdate(operation.body);
          result=await notices.cancel(request(),operation.path.split('/')[2]!,operation.body);
        } else throw new Error('Unexpected owning route in messaging fixture.');
        return JSON.parse(JSON.stringify(result));
      } catch(error) {
        if (error instanceof HttpException) Object.assign(error,{appStatus:error.getStatus()});
        throw error;
      }
    };
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),data.school,{dispatch} as AgentGateway,memory);
    const api=new AgentController(agent,memory), {id:thread}=await api.create(request({portal:'principal'}));
    const runFor=async(question:string,...responses:Providers.ModelReply[])=>{
      for (const response of responses) complete.mockResolvedValueOnce(response);
      return (await api.send(request({question,client_id:randomUUID()}),thread)).run_id;
    };
    const run=(...responses:Providers.ModelReply[])=>runFor('Read messages in the synthetic studio conversation and send a reply when needed.',...responses);
    const detail=async(runId:string)=>(await api.detail(request(),thread)).runs.find(item=>item.id===runId);
    const read=()=>call('conversations',{q:'Synthetic studio'});
    const messages=()=>call('conversation_messages',{id:conversation});
    const stage=async()=>{
      const runId=await run(read(),messages(),call('send_message',{record_id:conversation,body:sendText,reply_to_id:first.id}));
      return vi.waitFor(async()=>{
        const result=await detail(runId);
        expect(result?.action?.status).toBe('pending');
        return {runId,result:result!,actionId:result!.action!.id};
      });
    };
    const rows=()=>db.selectFrom('chat_messages').select(['id','body','client_id','reply_to_id']).where('conversation_id','=',conversation).execute();
    return {data,owning,notices,request,conversation,first,post,draftPost,editDraft,publishUpdate,cancelUpdate,
      api,thread,run,runFor,detail,read,messages,stage,rows};
  }

  it('shows verified message text without marking it read and withholds the old answer after an edit', async()=>{
    const f=await fixture();
    const readState=()=>db.selectFrom('chat_participants').select(['user_id','last_read_at']).where('conversation_id','=',f.conversation).orderBy('user_id').execute();
    const before=await readState();
    const runId=await f.run(f.read(),f.messages(),answer(originalText));
    await vi.waitFor(async()=>expect(await f.detail(runId)).toMatchObject({status:'completed',answer:originalText}));
    expect(await readState()).toEqual(before);
    await f.owning.edit(f.request({body:'Synthetic corrected note.'}),f.conversation,f.first.id);
    expect(await f.detail(runId)).toMatchObject({status:'completed',progress:'Source unavailable'});
    expect((await f.detail(runId))?.answer).not.toContain(originalText);
    const stored=(await sql<{answer:string}>`SELECT answer FROM agent_runs WHERE id=${runId}::uuid`.execute(db)).rows[0];
    expect(stored?.answer).toBe(originalText);
  });

  it('rejects a different learner context on the message owner read', async()=>{
    const f=await fixture();
    const request=f.request({},f.data.guardian);
    await expect(f.owning.messages(request,f.conversation,undefined,undefined,undefined,f.data.learner.id)).resolves.toMatchObject({results:[{body:originalText}]});
    await expect(f.owning.messages(request,f.conversation,undefined,undefined,undefined,f.data.secondLearner.id)).rejects.toThrow(/learner|conversation/i);
  });

  it('requires the exact review and sends once through the ordinary owner', async()=>{
    const f=await fixture();
    const {result,actionId}=await f.stage();
    expect(result.action).toMatchObject({capability:'send_message',input:{body:{body:sendText,conversation:'Synthetic studio conversation',recipient_count:1,reply_excerpt:originalText}}});
    expect(f.post).not.toHaveBeenCalled();
    expect(await f.rows()).toHaveLength(1);
    const confirm=()=>f.api.decide(f.request({decision:'confirm'}),f.thread,actionId);
    const receipts=await Promise.all([confirm(),confirm()]);
    expect(receipts.some(receipt=>receipt.status==='succeeded')).toBe(true);
    expect(f.post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({body:sendText,reply_to_id:f.first.id,client_id:actionId,
      expected_delivery_revision:expect.stringMatching(/^[a-f0-9]{64}$/u)}));
    expect(await f.rows()).toHaveLength(2);
    expect(await f.rows()).toEqual(expect.arrayContaining([expect.objectContaining({body:sendText,client_id:actionId,reply_to_id:f.first.id})]));
  });

  it('refuses a recipient change at the owning transaction even after the Assistant admitted dispatch', async()=>{
    let changeRecipient:()=>Promise<void>=()=>Promise.resolve();
    const f=await fixture({beforeSend:()=>changeRecipient()});
    const {actionId}=await f.stage();
    changeRecipient=async()=>{await db.updateTable('users').set({first_name:'Renamed synthetic recipient'}).where('id','=',f.data.guardian.id).execute();};
    const record=await f.api.decide(f.request({decision:'confirm'}),f.thread,actionId);
    expect(record.status).toBe('failed');
    expect(await f.rows()).toHaveLength(1);
  });

  it('retires a pending legacy send without a current audience revision', async()=>{
    const f=await fixture();
    const {actionId,runId}=await f.stage();
    await sql`UPDATE agent_actions SET input=jsonb_build_object('id',input->'id','basis_id',input->'basis_id',
      'body',jsonb_build_object('body',input->'body'->'body','reply_to_id',input->'body'->'reply_to_id'))
      WHERE id=${actionId}::uuid`.execute(db);
    expect(await f.detail(runId)).toMatchObject({status:'completed',action:{status:'stale'}});
    await expect(f.api.decide(f.request({decision:'confirm'}),f.thread,actionId)).resolves.toMatchObject({status:'stale'});
    expect(f.post).not.toHaveBeenCalled();
    expect(await f.rows()).toHaveLength(1);
  });

  it('saves only the reviewed Update draft and supports a current scoped read of the saved text', async()=>{
    const f=await fixture();
    const title='Synthetic studio notice',body='Synthetic update for studio guardians.';
    const runId=await f.runFor('Draft a campus update for the guardians of Class 7 A.',
      call('find_tools',{query:'create_update_draft update_audiences'}),
      call('create_update_draft',{title,body,response_mode:'information',audiences:[{kind:'class_guardians',class_section_id:f.data.classId}]}));
    const review=await vi.waitFor(async()=>{
      const result=await f.detail(runId);
      expect(result?.action?.status).toBe('pending');
      return result!.action!;
    });
    expect(review.input).toMatchObject({body:{title,body,audience_labels:['Class 7A guardians']}});
    expect(f.draftPost).not.toHaveBeenCalled();
    expect((await sql`SELECT id FROM school_notices WHERE school_id=${f.data.schoolId}::uuid`.execute(db)).rows).toHaveLength(0);
    const confirm=()=>f.api.decide(f.request({decision:'confirm'}),f.thread,review.id);
    expect((await Promise.all([confirm(),confirm()])).some(receipt=>receipt.status==='succeeded')).toBe(true);
    expect(f.draftPost).toHaveBeenCalledTimes(1);
    const saved=(await sql<{id:string;status:string;body:string}>`SELECT id,status,body FROM school_notices
      WHERE school_id=${f.data.schoolId}::uuid`.execute(db)).rows[0]!;
    expect(saved).toMatchObject({status:'draft',body});
    expect(await db.selectFrom('school_notice_recipients').select('id').where('notice_id','=',saved.id).execute()).toHaveLength(0);
    const checked=await f.runFor('Show what is written in my saved studio update draft.',
      call('find_tools',{query:'school_updates update_details'}),call('school_updates',{status:'draft',search:title}),
      call('update_details',{id:saved.id}),answer(body));
    await vi.waitFor(async()=>expect(await f.detail(checked)).toMatchObject({status:'completed',answer:body}));
    expect(await db.selectFrom('school_notice_recipients').select('id').where('notice_id','=',saved.id).execute()).toHaveLength(0);
  });

  async function savedUpdate(f:Awaited<ReturnType<typeof fixture>>) {
    const content={school_id:f.data.schoolId,title:'Fictional studio update',body:'Families can review the studio handout.',
      response_mode:'information',priority:'normal',audiences:[{kind:'class_guardians',class_section_id:f.data.classId}],idempotency_key:randomUUID()};
    return f.notices.create(f.request(),content);
  }

  async function reviewedUpdate(f:Awaited<ReturnType<typeof fixture>>, id:string,status:'draft'|'published',
    tool:'edit_update_draft'|'publish_update'|'cancel_published_update',question:string,inputs:Record<string,unknown>={}) {
    const run=await f.runFor(question,call('find_tools',{query:'school_updates'}),call('school_updates',{status}),
      call('find_tools',{query:tool}),call(tool,{record_id:id,...inputs}));
    return vi.waitFor(async()=>{
      const result=await f.detail(run);
      expect(result?.action?.status,result?.answer).toBe('pending');
      return result!.action!;
    },{timeout:5000});
  }

  it('edits, publishes and cancels an exact Update only through three distinct confirmed owning actions',async()=>{
    const f=await fixture(),draft=await savedUpdate(f);
    const body='Families can review the revised studio handout.';
    const edit=await reviewedUpdate(f,draft.id,'draft','edit_update_draft',`Revise the saved studio draft to say ${body}`,{body});
    expect(edit.input).toMatchObject({body:{body,expected_revision:1,audience_labels:['Class 7A guardians'],response_mode:'information'}});
    expect(f.editDraft).not.toHaveBeenCalled();
    const confirm=(id:string)=>f.api.decide(f.request({decision:'confirm'}),f.thread,id);
    expect(await confirm(edit.id)).toMatchObject({status:'succeeded',receipt:{result:{id:draft.id,status:'draft',revision:2}}});
    expect(f.editDraft).toHaveBeenCalledTimes(1);
    const publication=await reviewedUpdate(f,draft.id,'draft','publish_update','Publish the revised saved studio Update to its saved audience.');
    expect(publication.input).toMatchObject({body:{body,audience:['Class 7A guardians'],recipient_records:1,in_app_deliveries:1,paper_followups:0},
      audience_hash:expect.stringMatching(/^[a-f0-9]{64}$/u)});
    expect(f.publishUpdate).not.toHaveBeenCalled();
    const notifications=()=>sql<{count:number}>`SELECT count(*)::int AS count FROM notifications
      WHERE metadata->>'notice_id'=${draft.id}`.execute(db).then(result=>result.rows[0]!.count);
    expect(await notifications()).toBe(0);
    const published=await confirm(publication.id);
    expect(published).toMatchObject({status:'succeeded',receipt:{result:{id:draft.id,status:'published',revision:3,recipient_count:1}}});
    expect(await confirm(publication.id)).toEqual(published);
    expect(f.publishUpdate).toHaveBeenCalledTimes(1);
    expect(await notifications()).toBe(1);
    const reason='The synthetic studio event has been cancelled.';
    const cancellation=await reviewedUpdate(f,draft.id,'published','cancel_published_update',`Cancel the studio Update. ${reason}`,{reason});
    expect(cancellation.input).toMatchObject({body:{reason,expected_revision:3,audience:['Class 7A guardians']}});
    expect(f.cancelUpdate).not.toHaveBeenCalled();
    expect(await notifications()).toBe(1);
    const cancelled=await confirm(cancellation.id);
    expect(cancelled).toMatchObject({status:'succeeded',receipt:{result:{id:draft.id,status:'cancelled',revision:4}}});
    expect(await confirm(cancellation.id)).toEqual(cancelled);
    expect(await notifications()).toBe(2);
    expect(f.cancelUpdate).toHaveBeenCalledTimes(1);
    expect(await db.selectFrom('school_notice_recipients').select('id').where('notice_id','=',draft.id).execute()).toHaveLength(1);
  });

  it('refuses an app-to-paper delivery change after admission and keeps ordinary manual publish compatible',async()=>{
    let changeAudience:()=>Promise<void>=()=>Promise.resolve();
    const f=await fixture({beforePublish:()=>changeAudience()}),draft=await savedUpdate(f);
    const publication=await reviewedUpdate(f,draft.id,'draft','publish_update','Publish the synthetic studio Update.');
    changeAudience=async()=>{await db.updateTable('users').set({is_active:false}).where('id','=',f.data.guardian.id).execute();};
    const result=await f.api.decide(f.request({decision:'confirm'}),f.thread,publication.id);
    expect(result).toMatchObject({status:'failed'});
    expect(f.publishUpdate).toHaveBeenCalledTimes(1);
    expect(await db.selectFrom('school_notice_recipients').select('id').where('notice_id','=',draft.id).execute()).toHaveLength(0);
    expect(await f.notices.detail(f.request(),draft.id,{scope:'responsibility'})).toMatchObject({status:'draft',revision:1});
    await expect(f.notices.review(f.request({},f.data.otherTeacher),draft.id,{operation:'publish'})).rejects.toThrow('not found');
    const manual=await f.notices.publish(f.request(),draft.id,{expected_revision:1,idempotency_key:randomUUID()});
    expect(manual).toMatchObject({status:'published',recipient_count:1});
    const deliveries=await sql<{channel:string;status:string}>`SELECT channel,status FROM school_notice_delivery_attempts
      WHERE notice_id=${draft.id}::uuid`.execute(db);
    expect(deliveries.rows).toEqual([{channel:'paper',status:'queued'}]);
  });

  it.runIf(Boolean(process.env.SIMULATION_NOTICES_TEST_TARGET_URL))('keeps reviewed publication and delivery inside its captured owning world',async()=>{
    const f=await fixture(),draft=await savedUpdate(f),schoolId=f.data.schoolId,now=new Date().toISOString();
    const store=new SimulationSnapshotStore(requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL),
      requireIsolatedTestDatabaseUrl(process.env.SIMULATION_NOTICES_TEST_TARGET_URL),4);
    const connections:Kysely<Database>[]=[];
    try {
      const snapshot=await store.capture(schoolId,now);
      async function open() {
        const runId=randomUUID(),scenarioId=randomUUID();
        const branch=await createSimulationBranch(store.pool,snapshot,{run_id:runId,school_id:schoolId,scenario_id:scenarioId,
          namespace_id:`scenario:${scenarioId}:run:${runId}`});
        const compiler=new PostgresDialect({pool:store.pool});
        const connection=new Kysely<Database>({dialect:{createDriver:()=>new SimulationBranchDriver(store.pool,branch,snapshot),
          createAdapter:()=>compiler.createAdapter(),createQueryCompiler:()=>compiler.createQueryCompiler(),
          createIntrospector:connection=>compiler.createIntrospector(connection)}});
        connections.push(connection);
        const branchDb=connection as DatabaseService;
        const owner=new NoticesService(branchDb,new SchoolEventService(branchDb));
        const scope=simulationRequestEnvironment({institution_id:schoolId,scenario_id:scenarioId,run_id:runId,
          virtual_now:now,source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:'notice-review-test',checked_at:now});
        const run=<T>(action:()=>Promise<T>)=>executionEnvironmentStorage.run(scope,action);
        return {owner,run,connection};
      }
      const branch=await open(),sibling=await open();
      const read=(connection:Kysely<Database>)=>connection.selectFrom('school_notice_recipients').select('id').where('notice_id','=',draft.id).execute();
      const preview=await branch.run(()=>branch.owner.review(f.data.owner,draft.id,{operation:'publish'}));
      expect(preview.publication?.recipient_count).toBe(1);
      expect(await branch.run(()=>read(branch.connection))).toHaveLength(0);
      const input={expected_revision:draft.revision,expected_audience_hash:preview.publication!.audience_hash,idempotency_key:randomUUID()};
      const publish=()=>branch.run(()=>branch.owner.publish(f.request(),draft.id,input));
      const accepted=await publish();
      expect(accepted).toMatchObject({status:'published',revision:2,recipient_count:1});
      expect(await publish()).toEqual(accepted);
      expect(await branch.run(()=>read(branch.connection))).toHaveLength(1);
      expect(await sibling.run(()=>sibling.owner.detail(f.data.owner,draft.id,{scope:'responsibility'}))).toMatchObject({status:'draft',revision:1});
      expect(await sibling.run(()=>read(sibling.connection))).toHaveLength(0);
      expect(await f.notices.detail(f.request(),draft.id,{scope:'responsibility'})).toMatchObject({status:'draft',revision:1});
      expect(await read(db)).toHaveLength(0);
    } finally {
      for (const connection of connections) await connection.destroy();
      await store.pool.end();
    }
  },120_000);
});
