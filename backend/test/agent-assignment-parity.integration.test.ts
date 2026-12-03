import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { availableCapabilities, type ApiCommand } from '../src/agent/catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { LearningAssignmentHandoverController } from '../src/learning/learning-assignment-handover.controller.js';
import { LearningAssignmentHandoverService } from '../src/learning/learning-assignment-handover.service.js';
import { LearningAssignmentsController } from '../src/learning/learning-assignments.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { assignmentHandoverFixture } from './learning-assignment-handover.test-support.js';
import { createLearningAssignmentFixture } from './learning-assignments.test-support.js';
import { learningOfferingServices } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({ ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider:'ollama',model:'assignment-parity-fixture',complete }),
}));
const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
type Fixture = Awaited<ReturnType<typeof createLearningAssignmentFixture>>;
const tool = (name:string,args:Record<string,unknown>):Providers.ModelReply => ({text:'',calls:[{id:name,name,arguments:args}]});
const discover = (query:string) => tool('find_tools',{query});

describe.skipIf(!isolated)('Staff assignment parity through the existing owner and Assistant review',()=>{
  let db:DatabaseService;
  const agents:AgentService[]=[];
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','assignment-parity-fixture');
  });
  beforeEach(()=>complete.mockReset());
  afterEach(()=>{for(const agent of agents.splice(0)) agent.onModuleDestroy();});
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});

  async function harness(f:Fixture,portal:'teacher'|'principal'='teacher') {
    const actor=portal==='teacher'?f.teacher:f.owner,live=liveSessionExecutionEnvironment(f.schoolId),environment=live.environment;
    if(!environment)throw new Error('Expected a Live test environment.');
    const now=new Date(),sessionHash=randomUUID();
    await db.updateTable('staff_responsibility_types').set({capability_permissions:['ai.use','learning.assignments.manage']})
      .where('id','=',f.roleId).execute();
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',actor.id).execute();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:actor.id,active_school_id:f.schoolId,
      csrf_token:randomUUID(),created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+300000),ip_hash:null}).execute();
    const request = (body:unknown={}):AuthenticatedRequest => ({authUser:actor,body,requestId:randomUUID(),sessionHash,
      host:'assignments.fixture.example.test',protocol:'https',ip:'127.0.0.1',cookies:{},headers:{},
      executionEnvironment:environment,executionEnvironmentView:live.view}) as AuthenticatedRequest;
    const owner=new LearningAssignmentsController(f.assignments),writes=vi.fn<(command:ApiCommand)=>void>();
    const handovers=new LearningAssignmentHandoverController(new LearningAssignmentHandoverService(db,f.context,f.model));
    const invokeOwner:AgentGateway['dispatch']=(capability,input,scope,_credentials,actionId)=>executionEnvironmentStorage.run(environment,async()=>{
      const command=capability.request!(input,scope,actionId),req=request(command.body);
      const parts=command.path.split('/').filter(Boolean);
      expect(parts.slice(0,2)).toEqual(['learning','assignments']);
      const [, , id, action, learnerId, workAction]=parts;
      const query=Object.fromEntries(Object.entries(command.query??{}).map(([key,value])=>[key,String(value)]));
      if(id==='review-handovers') {
        if(command.method==='GET')return action?handovers.detail(req,action):handovers.list(req,query);
        if(command.method==='POST'&&action) {
          writes(command);
          return handovers.transfer(req,action,command.body);
        }
        throw new Error('Unexpected reviewer handover command.');
      }
      if(command.method==='GET') {
        if(!id)return owner.list(req,query);
        if(learnerId)return owner.work(req,id,learnerId);
        return owner.detail(req,id,undefined,query.page,query.authoring);
      }
      writes(command);
      if(command.method==='POST'&&!id)return owner.create(req,command.body);
      if(command.method==='PATCH'&&id)return owner.save(req,id,command.body);
      if(command.method==='POST'&&id&&action==='publish')return owner.publish(req,id,command.body);
      if(command.method==='POST'&&id&&learnerId&&workAction==='review')return owner.review(req,id,learnerId,command.body);
      throw new Error('Unexpected assignment owner command.');
    });
    const dispatch=vi.fn<AgentGateway['dispatch']>(async(...args)=>JSON.parse(JSON.stringify(await invokeOwner(...args))));
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),f.school,{dispatch} as unknown as AgentGateway,memory,f.assignments);
    agents.push(agent);
    const controller=new AgentController(agent,memory),{id:thread}=await controller.create(request({portal}));
    const send=async (question:string)=>(await controller.send(request({question,client_id:randomUUID()}),thread)).run_id;
    const detail=async (run:string)=>(await controller.detail(request(),thread)).runs.find(item=>item.id===run);
    const stage=async (question:string)=>{
      const run=await send(question);
      return {run,action:await vi.waitFor(async()=>{
        const result=await detail(run);
        const last=complete.mock.calls.at(-1)?.[0].at(-1);
        expect(result?.action?.status,JSON.stringify({result,lastTool:last?.role==='tool'?last.content:undefined})).toBe('pending');
        return result!.action!;
      },{timeout:5000})};
    };
    return {owner,writes,request,detail,stage,send,
      confirm:(actionId:string)=>controller.decide(request({decision:'confirm'}),thread,actionId)};
  }
  function readChoices(label:string,target:{context:'class'|'offering';context_id:string}) {
    complete.mockResolvedValueOnce(discover(label)).mockResolvedValueOnce(tool('read_assignment_authoring',target));
  }
  async function submit(f:Fixture,assignmentId:string,learnerId:string) {
    await f.assignments.saveWork(f.learner.actor,assignmentId,learnerId,{
      command_id:randomUUID(),expected_revision:0,body:'Submitted response on the stopping condition.',
    });
    return f.assignments.submit(f.learner.actor,assignmentId,learnerId,{
      command_id:randomUUID(),expected_revision:1,attempt_id:randomUUID(),
    });
  }

  it('saves, edits, publishes and records exact class feedback only through approved owner commands',async()=>{
    const f=await createLearningAssignmentFixture(db),agent=await harness(f);
    const context={context:'class' as const,context_id:f.classId},label='Class 7A assignment authoring';
    const due_at=new Date(Date.now()+5*86_400_000).toISOString();
    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('create_staff_assignment')).mockResolvedValueOnce(tool('create_staff_assignment',{
      ...context,body:{title:'Explain a loop',instructions:'Explain the stopping condition.',reviewer_id:f.teacher.id,term_id:f.termId,
        due_at,submission_mode:'text',max_attempts:2},
    }));
    const created=await agent.stage('Save an assignment about loops for Class 7A with the named reviewer.');
    expect(created.action.input.body).toMatchObject({reviewer_id:f.teacher.id,term_id:f.termId,submission_mode:'text',max_attempts:2,due_at});
    expect(agent.writes).not.toHaveBeenCalled();
    expect(await agent.confirm(created.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id:created.action.id,revision:1}}});
    const id=created.action.id;
    expect(await agent.confirm(id)).toMatchObject({status:'succeeded'});
    expect(agent.writes).toHaveBeenCalledTimes(1);
    expect(await f.assignments.detail(f.teacher,id)).toMatchObject({item:{state:'draft',revision:1}});
    expect(await f.assignments.detail(f.teacher,id)).not.toHaveProperty('authoring_options');
    expect(await agent.owner.detail(agent.request(),id,undefined,undefined,'1')).toMatchObject({
      authoring_options:{reviewers:expect.arrayContaining([expect.objectContaining({id:f.teacher.id})])},
    });
    await expect(f.assignments.detail(f.otherTeacher,id,undefined,undefined,true)).rejects.toThrow();

    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('edit_staff_assignment')).mockResolvedValueOnce(tool('edit_staff_assignment',{
      ...context,id,body:{title:'Explain a counting loop'},
    }));
    const edited=await agent.stage('Rename the draft to Explain a counting loop.');
    expect(edited.action.input.body).toMatchObject({title:'Explain a counting loop',instructions:'Explain the stopping condition.',
      due_at,submission_mode:'text',max_attempts:2});
    expect(await agent.confirm(edited.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id,revision:2}}});
    expect((await agent.detail(edited.run))?.action?.status).toBe('succeeded');

    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('publish_staff_assignment')).mockResolvedValueOnce(tool('publish_staff_assignment',{...context,id}));
    const published=await agent.stage('Publish the saved counting loop assignment to its current class.');
    expect(published.action.input.body).toMatchObject({title:'Explain a counting loop',audience_count:2,reviewer_id:f.teacher.id});
    expect(await f.assignments.detail(f.teacher,id)).toMatchObject({item:{state:'draft',revision:2}});
    expect(await agent.confirm(published.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id,revision:3,audience_count:2}}});
    expect((await agent.detail(published.run))?.action?.status).toBe('succeeded');

    const attempt=await submit(f,id,f.learner.id);
    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('read_staff_assignment')).mockResolvedValueOnce(tool('read_staff_assignment',{...context,id}))
      .mockResolvedValueOnce(discover('read_assignment_attempt')).mockResolvedValueOnce(tool('read_assignment_attempt',{...context,id,learner_id:f.learner.id}))
      .mockResolvedValueOnce(discover('review_assignment_attempt')).mockResolvedValueOnce(tool('review_assignment_attempt',{
        ...context,id,learner_id:f.learner.id,attempt_id:attempt.attempt_id,
        body:{decision:'request_changes',feedback:'Show which comparison stops the loop.'},
      }));
    const reviewed=await agent.stage('For Sana’s latest submission, request changes with my note about the stopping comparison.');
    expect(reviewed.action.input.body).toMatchObject({learner_name:'Sana',attempt_number:1,feedback:'Show which comparison stops the loop.'});
    expect(await f.assignments.detail(f.learner.actor,id,f.learner.id)).toMatchObject({state:'submitted'});
    expect(await agent.confirm(reviewed.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id,student_id:f.learner.id,attempt_id:attempt.attempt_id,decision:'request_changes'}}});
    expect(await agent.confirm(reviewed.action.id)).toMatchObject({status:'succeeded'});
    expect((await agent.detail(reviewed.run))?.action?.status).toBe('succeeded');
    expect(await f.assignments.detail(f.learner.actor,id,f.learner.id)).toMatchObject({state:'changes_requested'});
    expect(agent.writes.mock.calls.map(([command])=>command.method)).toEqual(['POST','PATCH','POST','POST']);
  },20000);

  it('uses a configured course offering’s canonical participant path and withholds wrong-context results',async()=>{
    const f=await createLearningAssignmentFixture(db),agent=await harness(f),learning=learningOfferingServices(db);
    const teacher=await db.selectFrom('staff_profiles').select('person_id').where('school_id','=',f.schoolId)
      .where('user_id','=',f.teacher.id).executeTakeFirstOrThrow();
    const [instructor,learner]=await Promise.all([
      learning.people.detail(f.owner,f.schoolId,teacher.person_id),
      learning.people.detail(f.owner,f.schoolId,f.learner.personId),
    ]);
    const offeringId=randomUUID(),subject=await db.insertInto('subjects').values({
      school_id:f.schoolId,code:'NUM',name:'Numerical methods',short_name:'Numerics',color:'#2563EB',icon:'book-open',
    }).returning('id').executeTakeFirstOrThrow();
    await learning.offerings.create(f.owner,{command_id:randomUUID(),offering_id:offeringId,name:'Numerical methods course',
      participants:[{id:learner.id,expected_revision:learner.revision}],instructor:{id:instructor.id,expected_revision:instructor.revision},starts_on:f.date,
      academic_context:{term_id:f.termId,subject_id:subject.id,course_code:'MATH-301',credits:4}});
    const context={context:'offering' as const,context_id:offeringId},label='Numerical methods course assignment';
    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('create_staff_assignment')).mockResolvedValueOnce(tool('create_staff_assignment',{
      ...context,body:{title:'Newton iteration',instructions:'Explain one convergence criterion.',reviewer_id:f.teacher.id},
    }));
    const created=await agent.stage('Save my Numerical methods assignment draft.');
    expect(await agent.confirm(created.action.id)).toMatchObject({status:'succeeded'});
    const id=created.action.id;
    expect(agent.writes.mock.lastCall?.[0].body).toMatchObject({offering_id:offeringId,context_kind:'learning_offering'});
    expect(agent.writes.mock.lastCall?.[0].body).not.toHaveProperty('term_id');
    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('publish_staff_assignment')).mockResolvedValueOnce(tool('publish_staff_assignment',{...context,id}));
    const published=await agent.stage('Publish to the highlighted offering.');
    expect(await agent.confirm(published.action.id)).toMatchObject({status:'succeeded'});
    const attempt=await submit(f,id,f.learner.personId);
    expect(await f.assignments.detail(f.teacher,id,f.learner.personId)).toMatchObject({context:'reviewer',draft:null,can_review:true});

    readChoices(label,context);
    complete.mockResolvedValueOnce(discover('read_staff_assignment')).mockResolvedValueOnce(tool('read_staff_assignment',{...context,id}))
      .mockResolvedValueOnce(discover('read_assignment_attempt'))
      .mockResolvedValueOnce(tool('read_assignment_attempt',{...context,id,learner_id:f.learner.personId}))
      .mockResolvedValueOnce(discover('review_assignment_attempt')).mockResolvedValueOnce(tool('review_assignment_attempt',{
        ...context,id,learner_id:f.learner.personId,attempt_id:attempt.attempt_id,body:{decision:'reviewed',feedback:'The stopping criterion is clear.'},
      }));
    const reviewed=await agent.stage('Mark this latest submitted offering attempt reviewed with the exact feedback supplied.');
    expect(await agent.confirm(reviewed.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id,person_id:f.learner.personId,attempt_id:attempt.attempt_id}}});
    expect(agent.writes.mock.lastCall?.[0].path).toBe(`/learning/assignments/${id}/people/${f.learner.personId}/review/`);

    const read=availableCapabilities({userId:f.teacher.id,schoolId:f.schoolId,portal:'teacher',studentId:null,permissions:['ai.use'],timezone:'UTC'})
      .find(cap=>cap.name==='read_staff_assignment')!;
    const data=await f.assignments.detail(f.teacher,id);
    const scope={userId:f.teacher.id,schoolId:f.schoolId,portal:'teacher' as const,studentId:null,permissions:['ai.use'],timezone:'UTC'};
    expect(()=>read.sourceProjection!(data,{context:'class',context_id:f.classId,id},scope)).toThrow(/unavailable/i);
    expect(()=>read.sourceProjection!(data,{...context,id},{...scope,schoolId:randomUUID()})).toThrow(/unavailable/i);
    await expect(f.assignments.detail(f.otherTeacher,id,f.learner.personId)).rejects.toThrow();
  },20000);

  it('stops a publication whose owner draft changes while confirmation is open',async()=>{
    const f=await createLearningAssignmentFixture(db),agent=await harness(f);
    const source=f.input(),saved=await f.assignments.save(f.teacher,source);
    const context={context:'class' as const,context_id:f.classId};
    readChoices('Class 7A assignment authoring',context);
    complete.mockResolvedValueOnce(discover('publish_staff_assignment')).mockResolvedValueOnce(tool('publish_staff_assignment',{...context,id:saved.id}));
    const pending=await agent.stage('Publish my saved class draft.');
    await f.assignments.save(f.teacher,{...source,command_id:randomUUID(),expected_revision:saved.revision,title:'Teacher made a manual change'});
    expect(await agent.confirm(pending.action.id)).toMatchObject({status:'stale'});
    expect(agent.writes).not.toHaveBeenCalled();
    expect(await f.assignments.detail(f.teacher,saved.id)).toMatchObject({item:{state:'draft',title:'Teacher made a manual change',revision:2}});
  },12000);

  it('reissues existing review work to an explicitly chosen eligible successor without exposing submissions to setup',async()=>{
    const f=await assignmentHandoverFixture(db),agent=await harness(f,'principal');
    const {assignment_id:id}=await f.publish(),attempt=await submit(f,id,f.learner.id);
    const before=await f.handovers.detail(f.owner,id);
    expect(before).toMatchObject({id,reviewer:{id:f.teacher.id},pending_reviews:1,
      reviewers:[{id:f.otherTeacher.id,name:expect.any(String)}]});
    complete.mockResolvedValueOnce(discover('list_assignment_review_handovers')).mockResolvedValueOnce(tool('list_assignment_review_handovers',{}))
      .mockResolvedValueOnce(discover('read_assignment_review_handover')).mockResolvedValueOnce(tool('read_assignment_review_handover',{id}))
      .mockResolvedValueOnce(discover('transfer_assignment_review')).mockResolvedValueOnce(tool('transfer_assignment_review',{
        id,body:{reviewer_id:f.otherTeacher.id,reason:'Use the already appointed successor for review cover.'},
      }));
    const reviewed=await agent.stage('Hand over the pending assignment review to the currently appointed successor for cover.');
    expect(reviewed.action.input.body).toMatchObject({pending_reviews:1,reviewer_id:f.otherTeacher.id,
      reason:'Use the already appointed successor for review cover.'});
    expect(JSON.stringify(complete.mock.calls.at(-1)?.[0])).not.toContain('Submitted response on the stopping condition.');
    expect(agent.writes).not.toHaveBeenCalled();
    expect(await f.handovers.detail(f.owner,id)).toMatchObject({reviewer:{id:f.teacher.id},revision:before.revision});
    expect(await agent.confirm(reviewed.action.id)).toMatchObject({status:'succeeded',receipt:{result:{
      id,reviewer_id:f.otherTeacher.id,handover_id:reviewed.action.id,reviews_reissued:1,revision:before.revision+1,
    }}});
    expect(await agent.confirm(reviewed.action.id)).toMatchObject({status:'succeeded'});
    expect(agent.writes).toHaveBeenCalledTimes(1);
    expect(await f.assignments.detail(f.otherTeacher,id,f.learner.id)).toMatchObject({draft:null,can_review:true,
      attempts:[{id:attempt.attempt_id,body:'Submitted response on the stopping condition.'}]});
    await expect(f.assignments.detail(f.teacher,id,f.learner.id)).rejects.toThrow();
    const retained=await agent.detail(reviewed.run);
    expect(retained?.action?.status,JSON.stringify(retained)).toBe('succeeded');
  },12000);

  it('does not surface private reviewer tools in the learner or guardian conversations',()=>{
    const scope={userId:randomUUID(),schoolId:randomUUID(),studentId:randomUUID(),permissions:['ai.use'],timezone:'UTC'};
    for(const portal of ['student','parent'] as const) {
      expect(availableCapabilities({...scope,portal}).map(cap=>cap.name)).not.toContain('read_assignment_attempt');
      expect(availableCapabilities({...scope,portal}).map(cap=>cap.name)).not.toContain('review_assignment_attempt');
    }
  });
});
