import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcademicReportsController } from '../src/academic-reports/academic-reports.controller.js';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { availableCapabilities, type ApiCommand } from '../src/agent/catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { AssessmentsController } from '../src/assessments/assessments.controller.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createAcademicOfferingFixture, publishAcademicOfferingAssessment } from './academic-offering-cycle.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const {complete}=vi.hoisted(()=>({complete:vi.fn<Providers.AgentModel['complete']>()}));
vi.mock('../src/agent/providers.js',async importOriginal=>({...await importOriginal<typeof Providers>(),
  createAgentModel:()=>({provider:'ollama',model:'published-results-parity-fixture',complete}),
}));
const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
if(isolated)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
type Fixture=Awaited<ReturnType<typeof createAcademicOfferingFixture>>;
const tool=(name:string,args:Record<string,unknown>):Providers.ModelReply=>({text:'',calls:[{id:name,name,arguments:args}]});
const discover=(name:string)=>tool('find_tools',{query:name});
const bands=[
  {code:'F',label:'Fail',minimum_percentage:0,maximum_percentage:49.99,passed:false,grade_points:0},
  {code:'A',label:'Pass',minimum_percentage:50,maximum_percentage:100,passed:true,grade_points:10},
];

describe.skipIf(!isolated)('Canonical own Results and Reports and exact course report remarks',()=>{
  let db:DatabaseService;
  const agents:AgentService[]=[];
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','published-results-parity-fixture');
  });
  beforeEach(()=>complete.mockReset());
  afterEach(()=>{for(const agent of agents.splice(0))agent.onModuleDestroy();});
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});

  async function harness(f:Fixture,actor:AuthUser,portal:'teacher'|'principal') {
    const live=liveSessionExecutionEnvironment(f.schoolId),environment=live.environment;
    if(!environment)throw new Error('Expected a Live test environment.');
    const now=new Date(),sessionHash=randomUUID();
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',actor.id).execute();
    await db.insertInto('auth_sessions').values({token_hash:sessionHash,user_id:actor.id,active_school_id:f.schoolId,
      csrf_token:randomUUID(),created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+300000),ip_hash:null}).execute();
    const request=(body:unknown={}):AuthenticatedRequest=>({authUser:actor,body,requestId:randomUUID(),sessionHash,
      host:'results.fixture.example.test',protocol:'https',ip:'127.0.0.1',cookies:{},headers:{},
      executionEnvironment:environment,executionEnvironmentView:live.view}) as AuthenticatedRequest;
    const assessments=new AssessmentsController(f.assessments,f.exam),reports=new AcademicReportsController(f.reports);
    const writes=vi.fn<(command:ApiCommand)=>void>();
    const invokeOwner:AgentGateway['dispatch']=(cap,input,scope,_credentials,actionId)=>executionEnvironmentStorage.run(environment,async()=>{
      const command=cap.request!(input,scope,actionId),req=request(command.body);
      const [root,school,domain,view,batch,section,learner,operation]=command.path.split('/').filter(Boolean);
      if(root!=='schools'||school!==f.schoolId)throw new Error('The test command did not select its campus.');
      if(command.method==='GET'&&view==='mine')return domain==='assessments'?assessments.ownResults(req,school):reports.mine(req,school);
      if(command.method==='GET'&&view==='workspace')return reports.workspace(req,school,String(command.query?.academic_context));
      if(command.method==='GET'&&view==='batches'&&batch)return reports.reportDetail(req,school,batch);
      if(command.method==='PUT'&&view==='batches'&&batch&&section==='learners'&&learner&&operation==='comments') {
        writes(command);
        return reports.learnerComments(req,school,batch,learner,command.body);
      }
      throw new Error('Unexpected reports owner command.');
    });
    const dispatch=vi.fn<AgentGateway['dispatch']>(async(...args)=>JSON.parse(JSON.stringify(await invokeOwner(...args))));
    const memory=new AgentMemoryService(db),agent=new AgentService(db,new RolesService(db),classPracticeServices(db).school,
      {dispatch} as unknown as AgentGateway,memory);
    agents.push(agent);
    const controller=new AgentController(agent,memory),{id:thread}=await controller.create(request({portal}));
    const send=async(question:string)=>(await controller.send(request({question,client_id:randomUUID()}),thread)).run_id;
    const detail=async(run:string)=>(await controller.detail(request(),thread)).runs.find(item=>item.id===run);
    const startRemark=async(batch:string,learner:string,course_remark:string)=>{
      complete.mockResolvedValueOnce(discover('report_cards')).mockResolvedValueOnce(tool('report_cards',{}))
        .mockResolvedValueOnce(discover('read_course_report_learners')).mockResolvedValueOnce(tool('read_course_report_learners',{id:batch}))
        .mockResolvedValueOnce(discover('save_course_report_remarks'))
        .mockResolvedValueOnce(tool('save_course_report_remarks',{id:batch,learner_id:learner,course_remark}));
      const run=await send('Prepare the stated course remark for this learner’s draft term report.');
      return {run,action:await vi.waitFor(async()=>{
        const row=await detail(run),last=complete.mock.calls.at(-1)?.[0].at(-1);
        expect(row?.action?.status,JSON.stringify({row,lastTool:last?.role==='tool'?last.content:undefined})).toBe('pending');
        return row!.action!;
      },{timeout:12000})};
    };
    return {send,detail,startRemark,writes,dispatch,confirm:(actionId:string)=>controller.decide(request({decision:'confirm'}),thread,actionId)};
  }
  async function prepareCourseReport(f:Fixture) {
    const policy=await f.reports.createPolicy(f.owner,f.schoolId,{name:'Course GPA',code:'COURSE-GPA',idempotency_key:randomUUID(),
      configuration:{schema_version:1,result_format:'gpa',grade_point_scale:10,aggregation:'credit_weighted',decimal_places:2,
        absence_treatment:'incomplete',exemption_treatment:'exclude',gpa_failure_treatment:'include',bands}});
    await f.reports.activatePolicy(f.owner,f.schoolId,policy.id,{expected_revision:policy.revision,note:'Review GPA policy',idempotency_key:randomUUID()});
    const assessment=await publishAcademicOfferingAssessment(db,f,f.source.id,{title:'Distributed Systems Portfolio',marks:85,gradingPolicyId:policy.id});
    const course=f.courses.find(row=>row.id===f.source.id)!;
    let scheme=await f.reports.createScheme(f.owner,f.schoolId,{context_kind:'learning_offering',offering_ids:[f.source.id],term_id:f.termId,
      name:'Semester I progress',code:'SEM1-GPA',grading_policy_id:policy.id,programme_key:'MTECH-DATA-ENGINEERING',term_index:1,
      review_mode:'owner_review',idempotency_key:randomUUID()});
    scheme=await f.reports.saveSubjectPlan(f.owner,f.schoolId,scheme.id,{offering_id:f.source.id,subject_id:course.subject_id,
      course_code:course.course_code,credits:Number(course.credits),expected_revision:scheme.revision,idempotency_key:randomUUID(),
      components:[{code:'PORT',name:'Portfolio',weight_percentage:100,assessment_ids:[assessment.id]}]});
    const active=await f.reports.activateScheme(f.owner,f.schoolId,scheme.id,{expected_revision:scheme.revision,idempotency_key:randomUUID()});
    const batch=await f.reports.generateReport(f.owner,f.schoolId,scheme.id,{expected_revision:active.revision,idempotency_key:randomUUID()});
    return {assessment,batch};
  }
  async function row(batch:string,learner:string) {
    return db.selectFrom('grading_report_students').selectAll().where('batch_id','=',batch).where('learner_id','=',learner).executeTakeFirstOrThrow();
  }
  async function addOwnChatEligibility(f:Fixture) {
    // A dual staff/learner account can already open Chat. The fixture does not
    // invent a legacy student profile or change neutral-only app eligibility.
    await db.insertInto('school_memberships').values({school_id:f.schoolId,user_id:f.learner.actor.id,role:'staff',is_active:true}).execute();
    await sql`INSERT INTO school_access_exceptions(school_id,user_id,permission,reason,source_kind,scope_kind,valid_from,valid_until,review_due_on,created_by)
      VALUES(${f.schoolId}::uuid,${f.learner.actor.id}::uuid,'ai.use','Synthetic enrolled staff member','manual','institution',
      ${f.date(-1)}::date,${f.date(20)}::date,${f.date(20)}::date,${f.owner.id}::uuid)`.execute(db);
  }

  it('preserves the other remark and exposes only the learner’s published course data in the approved GPA format',async()=>{
    const f=await createAcademicOfferingFixture(db),{assessment,batch}=await prepareCourseReport(f);
    const unrelated=await publishAcademicOfferingAssessment(db,f,f.destination.id,{title:'Other learner exclusive assessment',marks:63});
    const initial=await row(batch.id,f.learner.id);
    await f.reports.updateComments(f.owner,f.schoolId,batch.id,f.learner.id,{
      expected_revision:initial.comment_revision,expected_batch_revision:batch.revision,
      idempotency_key:randomUUID(),principal_comment:'Keep the existing institution remark.',
    },'learner');
    const manager=await harness(f,f.owner,'principal'),pending=await manager.startRemark(batch.id,f.learner.id,'Clear reasoning about consensus.');
    expect(pending.action.input.body).toMatchObject({course_remark:'Clear reasoning about consensus.',
      institution_remark:'Keep the existing institution remark.'});
    expect(manager.writes).not.toHaveBeenCalled();
    expect((await row(batch.id,f.learner.id)).class_teacher_comment).toBe('');
    expect(await manager.confirm(pending.action.id)).toMatchObject({status:'succeeded',receipt:{result:{id:initial.id,learner_id:f.learner.id}}});
    expect(await manager.confirm(pending.action.id)).toMatchObject({status:'succeeded'});
    expect(manager.writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({method:'PUT',body:expect.objectContaining({
      idempotency_key:pending.action.id,principal_comment:'Keep the existing institution remark.',
    })}));
    expect((await manager.detail(pending.run))?.action?.status).toBe('succeeded');
    expect(await f.reports.ownReports(f.learner.actor,f.schoolId)).toMatchObject({reports:[]});
    await expect(f.reports.reportDetail(f.instructor.actor,f.schoolId,batch.id)).rejects.toThrow(/institution report operator/u);
    const current=await db.selectFrom('grading_report_batches').select('revision').where('id','=',batch.id).executeTakeFirstOrThrow();
    const reviewed=await f.reports.batchAction(f.owner,f.schoolId,batch.id,'review',{expected_revision:current.revision,
      note:'Review the exact result snapshot and remarks',idempotency_key:randomUUID()});
    await f.reports.batchAction(f.owner,f.schoolId,batch.id,'publish',{expected_revision:reviewed.revision,
      note:'Publish this reviewed report',idempotency_key:randomUUID()});
    const publication=await db.selectFrom('assessment_publications').select('id').where('assessment_id','=',assessment.id).executeTakeFirstOrThrow();
    await addOwnChatEligibility(f);
    const learner=await harness(f,f.learner.actor,'teacher');
    complete.mockResolvedValueOnce(discover('read_my_campus_assessment_results')).mockResolvedValueOnce(tool('read_my_campus_assessment_results',{}))
      .mockResolvedValueOnce(tool('read_my_campus_assessment_results',{id:assessment.id,publication_id:publication.id}))
      .mockResolvedValueOnce(discover('read_my_campus_progress_reports')).mockResolvedValueOnce(tool('read_my_campus_progress_reports',{}))
      .mockResolvedValueOnce(tool('read_my_campus_progress_reports',{id:batch.id})).mockResolvedValueOnce({text:'Your course portfolio and progress report are published.',calls:[]});
    const run=await learner.send('Show my published course portfolio and term progress report.');
    const completed=await vi.waitFor(async()=>{
      const result=await learner.detail(run);
      expect(result?.status,JSON.stringify(result)).toBe('completed');
      return result!;
    },{timeout:12000});
    const messages=complete.mock.calls.at(-1)![0].filter(message=>message.role==='tool');
    const outputs=messages.map(message=>JSON.parse(message.content)?.data).filter(Boolean);
    expect(outputs).toContainEqual(expect.objectContaining({result:expect.objectContaining({id:assessment.id,format:'gpa',grade_points:expect.anything()})}));
    expect(outputs).toContainEqual(expect.objectContaining({report:expect.objectContaining({id:batch.id,format:'gpa',
      course_or_class_remark:'Clear reasoning about consensus.',institution_remark:'Keep the existing institution remark.'})}));
    const modelData=JSON.stringify(outputs);
    for(const excluded of [unrelated.id,'Other learner exclusive assessment','"marks":','"overall_percentage":'])expect(modelData).not.toContain(excluded);
    expect(completed.evidence.map(item=>item.href)).toContain(`/areas/reports/progress?scope=mine&person_id=${f.learner.id}&report_batch_id=${batch.id}`);
    await expect(f.assessments.ownResults(f.learner.actor,f.schoolId,f.secondLearner.id)).rejects.toThrow();
    await expect(f.reports.ownReports(f.learner.actor,f.schoolId,f.secondLearner.id)).rejects.toThrow();
    expect(learner.writes).not.toHaveBeenCalled();
  },60000);

  it('blocks a course remark reviewed against a changed batch or replaced learner remark',async()=>{
    const f=await createAcademicOfferingFixture(db),{batch}=await prepareCourseReport(f);
    const manager=await harness(f,f.owner,'principal'),pending=await manager.startRemark(batch.id,f.learner.id,'Original reviewed phrase.');
    const existing=await row(batch.id,f.learner.id);
    await f.reports.updateComments(f.owner,f.schoolId,batch.id,f.learner.id,{expected_revision:existing.comment_revision,
      expected_batch_revision:batch.revision,class_teacher_comment:'Newer manual edit.',idempotency_key:randomUUID()},'learner');
    expect(await manager.confirm(pending.action.id)).toMatchObject({status:'stale'});
    expect(manager.writes).not.toHaveBeenCalled();
    expect((await row(batch.id,f.learner.id)).class_teacher_comment).toBe('Newer manual edit.');
  },45000);

  it('keeps canonical-person reads out of parent threads and private course administration out of teacher threads',()=>{
    const scope={userId:randomUUID(),schoolId:randomUUID(),studentId:randomUUID(),permissions:['ai.use','reports.comment'],timezone:'UTC'};
    expect(availableCapabilities({...scope,portal:'parent'}).map(cap=>cap.name)).not.toContain('read_my_campus_progress_reports');
    expect(availableCapabilities({...scope,portal:'teacher'}).map(cap=>cap.name)).not.toContain('save_course_report_remarks');
  });
});
