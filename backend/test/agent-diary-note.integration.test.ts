import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as AgentProviders from '../src/agent/providers.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { SchoolController } from '../src/school/school.controller.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(()=>({complete:vi.fn()}));
vi.mock('../src/agent/providers.js',async importOriginal=>({
  ...await importOriginal<typeof AgentProviders>(),
  createAgentModel:()=>({provider:'ollama',model:'isolated-diary-note',complete}),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

type Fixture = Awaited<ReturnType<typeof createClassPracticeFixture>>;

describe.skipIf(!isolated)('Exact private Diary notes through the existing owner', () => {
  let db: DatabaseService;
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','isolated-diary-note');
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  function publishUpdate(f: Fixture) {
    return db.insertInto('diary_items').values({ school_id:f.schoolId,class_section_id:f.classId,term_id:f.termId,
      date:f.date,item_type:'announcement',subject_id:null,title:'Synthetic class update',body:'A published class update.',
      author_id:f.teacher.id,due_at:null,published_at:new Date(Date.now()-1000),requires_acknowledgement:false })
      .returning(['id']).executeTakeFirstOrThrow();
  }

  it.each(['confirm','stale'] as const)('uses exact Chat API review and preserves the %s boundary',async scenario=>{
    const f=await createClassPracticeFixture(db), item=await publishUpdate(f);
    const user=f.guardian, studentId=f.learner.id;
    const body='Synthetic exact private note from Chat.';
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',user.id).execute();
    const sessionHash=randomUUID(), host='fixture.example.test', started=new Date();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:user.id,csrf_token:randomUUID(),active_school_id:f.schoolId,
      created_at:started,last_seen_at:started,expires_at:new Date(started.getTime()+60_000),ip_hash:null}).execute();
    const request=(payload:unknown={},headers:Record<string,string>={})=>({authUser:user,body:payload,sessionHash,protocol:'https',host,
      headers:{host,...headers},cookies:{},requestId:randomUUID(),ip:'127.0.0.1'}) as unknown as AuthenticatedRequest;
    const owner=new SchoolController(f.school,f.events);
    const publish=vi.spyOn(owner,'note');
    const dispatch:AgentGateway['dispatch']=async(capability,input,scope,_credentials,actionId)=>{
      const command=capability.request!(input,scope,actionId);
      if (capability.name==='diary') return owner.diary(request(),studentId);
      if (capability.name==='diary_note_target') return owner.exactDiary(request(),item.id,studentId);
      if (capability.name==='add_diary_note' && actionId) return owner.note(request(command.body),item.id);
      throw new Error(`Unexpected fixture capability ${capability.name}`);
    };
    const memory=new AgentMemoryService(db), agent=new AgentService(db,new RolesService(db),f.school,{dispatch} as AgentGateway,memory);
    const http=new AgentController(agent,memory);
    try {
      const {id:thread}=await http.create(request({portal:'parent',student_id:studentId}));
      const call=(name:string,args:Record<string,unknown>)=>({text:'',calls:[{id:name,name,arguments:args}]});
      complete.mockReset().mockResolvedValueOnce(call('find_tools',{query:'add_diary_note diary private note'}))
        .mockResolvedValueOnce(call('diary',{})).mockResolvedValueOnce(call('add_diary_note',{record_id:item.id,body}))
        .mockResolvedValue({text:'Please review this private note.',calls:[]});
      const {run_id}=await http.send(request({client_id:randomUUID(),question:`Find my child's Diary update and send this private note: ${body}`}),thread);
      const run=await vi.waitFor(async()=>{
        const current=(await http.detail(request(),thread)).runs.find(value=>value.id===run_id);
        expect(current?.status).toBe('confirmation');
        return current!;
      },{timeout:5000});
      expect(publish).not.toHaveBeenCalled();
      const initial=await f.school.exactDiaryItem(user,item.id,studentId);
      const review=run.action!;
      expect(review).toMatchObject({status:'pending',capability:'add_diary_note',input:{id:item.id,body:{body},
        note_source_revision:initial.note_source_revision},labels:{[item.id]:'Synthetic class update'},contract:{control:'approval'}});
      if (scenario==='stale') await db.updateTable('diary_items').set({title:'Changed published update'}).where('id','=',item.id).execute();
      const confirm=()=>http.decide(request({decision:'confirm'}),thread,review.id);
      const result=await confirm();
      expect(result.status).toBe(scenario==='stale'?'stale':'succeeded');
      expect(await confirm()).toEqual(result);
      expect(publish).toHaveBeenCalledTimes(scenario==='stale'?0:1);
      const notes=await db.selectFrom('diary_notes').select(['id','body','student_id']).where('item_id','=',item.id).execute();
      expect(notes).toEqual(scenario==='confirm'?[{id:run.action!.id,body,student_id:studentId}]:[]);
    } finally { agent.onModuleDestroy(); }
  });

  it('rejects an earlier app claim before dispatch and keeps the ordinary learner controls available', async () => {
    const f=await createClassPracticeFixture(db);
    const item=await f.practice.publish(f.teacher,f.input());
    const school=new SchoolController(f.school,f.events);
    const actor=f.learner.actor, studentId=f.learner.id;
    const request=(body:unknown)=>({authUser:actor,body}) as AuthenticatedRequest;
    const claim={thread_id:randomUUID(),run_id:randomUUID(),root_id:randomUUID(),call_id:randomUUID()};
    await expect(school.note(request({student_id:studentId,body:'Draft from earlier app.',workspace_review:claim}),item.id)).rejects.toThrow();
    expect(()=>school.completeHomework(request({student_id:studentId,command:{command_id:randomUUID()},workspace_admission:claim}),item.id)).toThrow();
    await expect(school.reopenHomework(request({command:{command_id:randomUUID()},workspace_admission:claim}),item.id,studentId)).rejects.toThrow();
    expect((await f.school.exactDiaryItem(actor,item.id,studentId)).notes).toHaveLength(0);
    expect((await f.school.exactDiaryItem(actor,item.id,studentId)).completed).toBe(false);
    await expect(school.completeHomework(request({student_id:studentId}),item.id)).resolves.toMatchObject({completed:true});
    await expect(school.reopenHomework(request(undefined),item.id,studentId)).resolves.toMatchObject({completed:false});
  });

  it('deduplicates an ordinary exact published-update command and preserves manual entry',async()=>{
    const f=await createClassPracticeFixture(db), item=await publishUpdate(f);
    const actor=f.learner.actor,studentId=f.learner.id,actionId=randomUUID(),body='Exact API note.';
    const command={command_id:actionId,note_id:actionId};
    const [first,retry]=await Promise.all([
      f.school.addDiaryNote(actor,item.id,studentId,body,command),
      f.school.addDiaryNote(actor,item.id,studentId,body,command),
    ]);
    expect(first).toEqual(retry);
    expect(first).toMatchObject({id:actionId,body});
    await expect(f.school.addDiaryNote(actor,item.id,studentId,'Changed API note.',command)).rejects.toThrow(/belongs to another request/i);
    await expect(f.school.addDiaryNote(f.guardian,item.id,studentId,body,command)).rejects.toThrow(/belongs to another request/i);
    const manual=await f.school.addDiaryNote(actor,item.id,studentId,'Separate manual note.');
    expect(manual.id).not.toBe(actionId);
    expect(await db.selectFrom('event_outbox').select('id').where('aggregate_type','=','diary_note')
      .where('aggregate_id','=',actionId).execute()).toHaveLength(1);
    expect((await f.school.exactDiaryItem(actor,item.id,studentId)).notes).toHaveLength(2);
  });
});
