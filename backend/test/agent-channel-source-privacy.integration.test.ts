import 'reflect-metadata';
import { ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { AgentService } from '../src/agent/agent.service.js';
import { stableHash,type AgentGateway } from '../src/agent/gateway.js';
import type { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { projectWorkspaceAssignmentBasis } from '../src/learning/assignment-source-projection.js';
import { createLearningAssignmentFixture } from './learning-assignments.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled=process.env.TEST_DATABASE_ISOLATED==='true';
if(enabled)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
describe.skipIf(!enabled)('current owning-domain privacy before external assistant delivery',()=>{
  let db:DatabaseService;
  beforeAll(()=>{db=new DatabaseService();});
  afterAll(async()=>{await db?.destroy();});
  async function fixture() {
    const f=await createLearningAssignmentFixture(db);
    await sql`UPDATE users SET pro_features_enabled=true WHERE id=${f.teacher.id}::uuid`.execute(db);
    await sql`UPDATE staff_responsibility_types SET capability_permissions=ARRAY['learning.assignments.manage','attendance.view'],revision=revision+1
      WHERE id=${f.roleId}::uuid`.execute(db);
    await sql`INSERT INTO school_access_exceptions(school_id,user_id,permission,reason,source_kind,scope_kind,valid_from,valid_until,review_due_on,created_by)
      VALUES(${f.schoolId}::uuid,${f.teacher.id}::uuid,'ai.use','Isolated assistant privacy test','manual','institution',
        ${f.date}::date,${f.date}::date+2,${f.date}::date+1,${f.owner.id}::uuid)`.execute(db);
    const item=await f.publish();
    const input={context:'class' as const,context_id:f.classId,id:item.assignment_id,page:1};
    const original=projectWorkspaceAssignmentBasis(await f.assignments.detail(f.teacher,item.assignment_id),input,f.schoolId,null);
    const thread=(await sql<{id:string}>`INSERT INTO agent_threads(owner_id,school_id,portal,student_id)
      VALUES(${f.teacher.id}::uuid,${f.schoolId}::uuid,'teacher',NULL) RETURNING id`.execute(db)).rows[0]!;
    const retained=async(capability:string,args:Record<string,unknown>,source:unknown,answer:string)=>{
      const id=randomUUID(),evidence=[{id:randomUUID(),title:'Private fixture source',href:'/areas/messages/assignments',retrieved_at:new Date().toISOString(),capability}];
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,answer,progress,provider,model,evidence)
        VALUES(${id}::uuid,${thread.id}::uuid,${randomUUID()}::uuid,'Read my class','completed',${answer},'Complete',
          'fictional','fictional',${JSON.stringify(evidence)}::jsonb)`.execute(db);
      await sql`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
        VALUES(${id}::uuid,${capability},'read',${JSON.stringify(args)}::jsonb,${JSON.stringify(source)}::jsonb,${stableHash(source)})`.execute(db);
      return {id,evidence};
    };
    const savedAnswer='Private Class A learner answer';
    const safe=await retained('workspace_learning_assignments',input,original,savedAnswer);
    const ownerRead=async(capability:{name:string},arguments_:typeof input)=>{
      if(capability.name!=='workspace_learning_assignments')throw new Error('History called an unverified fixture capability.');
      return f.assignments.detail(f.teacher,arguments_.id);
    };
    const dispatch=vi.fn(ownerRead),roles=new RolesService(db);
    const agent=new AgentService(db,roles,f.school,{dispatch} as unknown as AgentGateway,{} as AgentMemoryService);
    const sessionHash=randomUUID(), now=new Date();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:f.teacher.id,csrf_token:randomUUID(),active_school_id:f.schoolId,
      created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+60_000),ip_hash:null}).execute();
    const request=(body:unknown={}):AuthenticatedRequest=>({authUser:f.teacher,requestId:randomUUID(),sessionHash,body,
      host:'privacy.fixture.example.test',protocol:'https',headers:{},cookies:{}} as AuthenticatedRequest);
    const detail=async(id:string)=>(await agent.detail(request(),thread.id)).runs.find(run=>run.id===id);
    const channel=(id:string)=>agent.channelRun(f.teacher,randomUUID(),thread.id,id);
    return {f,item,input,thread,retained,safe,savedAnswer,dispatch,roles,agent,request,detail,channel};
  }

  it('withholds a retained, verified class answer after only that class assignment is revoked',async()=>{
    const {f,item,safe,savedAnswer,roles,channel,detail}=await fixture();
    const otherClass=await db.insertInto('class_sections').values({school_id:f.schoolId,academic_year:'2026-27',grade:'7',section:'B'})
      .returning('id').executeTakeFirstOrThrow();
    await sql`INSERT INTO staff_responsibility_assignments(school_id,responsibility_type_id,staff_profile_id,class_section_id,starts_on,status,assigned_by)
      SELECT school_id,responsibility_type_id,staff_profile_id,${otherClass.id}::uuid,starts_on,'active',assigned_by
      FROM staff_responsibility_assignments WHERE id=${f.assignmentId}::uuid`.execute(db);
    expect(await channel(safe.id)).toMatchObject({answer:savedAnswer});
    await sql`UPDATE staff_responsibility_assignments SET status='revoked',revoked_by=${f.owner.id}::uuid,revoked_at=now(),
      revocation_reason='Isolated class reassignment',revision=revision+1 WHERE id=${f.assignmentId}::uuid`.execute(db);
    expect((await roles.effective(f.teacher,f.schoolId)).permissions).toEqual(expect.arrayContaining(['ai.use','learning.assignments.manage']));
    await expect(f.assignments.detail(f.teacher,item.assignment_id)).rejects.toThrow(/class assignment authority/i);
    const reply=await channel(safe.id);
    expect(reply).toMatchObject({progress:'Access changed',action:null});
    expect(reply.answer).not.toContain(savedAnswer);
    expect(await detail(safe.id)).toMatchObject({progress:'Access changed',action:null,evidence:[]});
    const stored=(await sql<{answer:string;evidence:unknown}>`SELECT answer,evidence FROM agent_runs WHERE id=${safe.id}::uuid`.execute(db)).rows[0];
    expect(stored).toEqual({answer:savedAnswer,evidence:safe.evidence});
  },30000);

  it('keeps safe history and identifies unsafe or unsupported sources without replaying either',async()=>{
    const {f,thread,retained,safe,savedAnswer,dispatch,agent,request,detail,channel,input}=await fixture();
    const unsafeAnswer='Private attendance answer that must stay hidden';
    const unsafe=await retained('class_registers',{date:f.date},{class_section_id:f.classId},unsafeAnswer);
    const unsupported=await retained('historical_reader_retired',{}, { id:f.classId },'Retained adapter fixture');
    expect(await detail(unsafe.id)).toMatchObject({progress:'Source verification unsupported',action:null,evidence:[]});
    dispatch.mockClear();
    expect(await detail(safe.id)).toMatchObject({answer:savedAnswer,evidence:safe.evidence});
    expect(await detail(unsafe.id)).toMatchObject({progress:'Source verification unsupported',action:null,evidence:[]});
    expect(await detail(unsupported.id)).toMatchObject({progress:'Source verification unsupported',action:null,evidence:[]});
    expect(await channel(unsafe.id)).toMatchObject({progress:'Source verification unsupported',action:null});
    const replay=(await agent.runEvents(request(),thread.id,unsafe.id)).events;
    expect(replay).toContainEqual({type:'STATE_SNAPSHOT',snapshot:{status:'completed',progress:'Source verification unsupported'}});
    expect(JSON.stringify(replay)).not.toContain(unsafeAnswer);
    expect(dispatch.mock.calls.every(([capability])=>capability.name==='workspace_learning_assignments')).toBe(true);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({name:'workspace_learning_assignments'}),input,expect.any(Object),
      expect.objectContaining({actorId:f.teacher.id}));
    const stored=(await sql<{answer:string;evidence:unknown}>`SELECT answer,evidence FROM agent_runs WHERE id=${unsafe.id}::uuid`.execute(db)).rows[0];
    expect(stored).toEqual({answer:unsafeAnswer,evidence:unsafe.evidence});
    expect(await db.selectFrom('attendance_registers').select('id').where('school_id','=',f.schoolId).execute()).toEqual([]);
  },30000);

  it('keeps the retained answer and evidence through a temporary failure and restores them after a verified recheck',async()=>{
    const {safe,savedAnswer,dispatch,detail}=await fixture();
    dispatch.mockRejectedValueOnce(new ServiceUnavailableException('Private source service diagnostic'));
    const unavailable=await detail(safe.id);
    expect(unavailable).toMatchObject({progress:'Source check temporarily unavailable',action:null,evidence:[]});
    expect(unavailable?.answer).not.toContain('Private source service diagnostic');
    expect(await detail(safe.id)).toMatchObject({answer:savedAnswer,evidence:safe.evidence});
  },30000);
});
