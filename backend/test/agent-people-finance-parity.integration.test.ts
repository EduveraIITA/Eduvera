import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { availableCapabilities, findCapabilities, type Portal } from '../src/agent/catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { CoordinationConfigurationService } from '../src/campus-model-core/coordination-configuration.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { FinanceArrangementsController } from '../src/operations/finance-arrangements.controller.js';
import { FeeCorrectionsController } from '../src/operations/fee-corrections.controller.js';
import { FeeCorrectionsService } from '../src/operations/fee-corrections.service.js';
import { FeeReviewService } from '../src/operations/fee-review.service.js';
import { NativeFeeReviewsModel } from '../src/operations/native-fee-reviews.model.js';
import { OperationsService } from '../src/operations/operations.service.js';
import { ParticipationPeopleController } from '../src/people/participation-people.controller.js';
import { ParticipationPeopleService } from '../src/people/participation-people.service.js';
import type { GuardianAuthorityService } from '../src/people/guardian-authority.service.js';
import { PeopleController } from '../src/people/people.controller.js';
import { PeopleService } from '../src/people/people.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { financeArrangementWork } from '../src/workspace/workflow-work.projection.js';
import { academicParticipationTestServices } from './academic-participation.test-support.js';
import { classPracticeServices, createClassPracticeFixture } from './class-practice.test-support.js';
import { createFinanceArrangementsFixture } from './finance-arrangements.test-support.js';
import { createStaffCoverageReconciliationTestDouble } from './staff-coverage-reconciliation.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({ ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'people-finance-parity-fixture', complete }),
}));
const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

const call = (name: string, args: Record<string,unknown>): Providers.ModelReply => ({ text: '', calls: [{ id: name, name, arguments: args }] });
const discover = (name: string) => call('find_tools', { query: name });

describe.skipIf(!isolated)('Assistant API parity through People and Finance owners', () => {
  let db: DatabaseService;
  const agents: AgentService[] = [];
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','people-finance-parity-fixture');
  });
  beforeEach(() => complete.mockReset());
  afterEach(() => { for (const agent of agents.splice(0)) agent.onModuleDestroy(); });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function harness(actor: AuthUser, schoolId: string, portal: Portal, ownerDispatch: (request: AuthenticatedRequest) => AgentGateway['dispatch'], studentId?: string) {
    const live = liveSessionExecutionEnvironment(schoolId), now = new Date(), sessionHash = randomUUID();
    const environment=live.environment;
    if (!environment) throw new Error('Expected a selected Live campus.');
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id','=',actor.id).execute();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: actor.id, active_school_id: schoolId,
      csrf_token: randomUUID(), created_at: now, last_seen_at: now, expires_at: new Date(now.getTime()+300000), ip_hash: null }).execute();
    const request = (body: unknown = {}): AuthenticatedRequest => ({ authUser: actor, body, requestId: randomUUID(), sessionHash,
      host: 'parity.fixture.example.test', protocol: 'https', ip: '127.0.0.1', cookies: {}, headers: {},
      executionEnvironment: live.environment, executionEnvironmentView: live.view }) as AuthenticatedRequest;
    const dispatch = vi.fn<AgentGateway['dispatch']>((...args) => executionEnvironmentStorage.run(environment, () => ownerDispatch(request())(...args)));
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db,new RolesService(db),classPracticeServices(db).school,{ dispatch } as unknown as AgentGateway,memory);
    agents.push(agent);
    const controller = new AgentController(agent,memory), {id: thread} = await controller.create(request({portal,...(studentId ? {student_id:studentId} : {})}));
    const send = async (question: string) => (await controller.send(request({question,client_id:randomUUID()}),thread)).run_id;
    const detail = async (id: string) => (await controller.detail(request(),thread)).runs.find(item => item.id === id);
    const stage = async (question: string) => {
      const run = await send(question);
      const pending = await vi.waitFor(async () => {
        const detailRow = await detail(run);
        expect(detailRow?.action?.status, JSON.stringify({detailRow,lastTool:complete.mock.lastCall?.[0].at(-1)})).toBe('pending');
        return detailRow!.action!;
      },{timeout:7000});
      return {run,pending};
    };
    const confirm = (actionId: string) => controller.decide(request({decision:'confirm'}),thread,actionId);
    return {dispatch,detail,stage,confirm,request,live};
  }

  it('uses the canonical owner to verify a person and confirm one versioned name correction', async () => {
    const f = await createClassPracticeFixture(db);
    const service = new ParticipationPeopleService(db,new SchoolEventService(db,f.core),f.core,f.core,f.core,f.core);
    const people = new ParticipationPeopleController(service);
    const writes = vi.fn();
    const agent = await harness(f.owner,f.schoolId,'principal',request => async (capability,input,scope,_credentials,actionId) => {
      const command = capability.request!(input,scope,actionId), prefix = `/schools/${f.schoolId}/people/participants`;
      if (command.path === prefix && command.method === 'GET') {
        return people.list(request,f.schoolId,Object.fromEntries(Object.entries(command.query ?? {}).map(([key,value])=>[key,String(value)])));
      }
      if (command.path === `${prefix}/${f.learner.personId}` && command.method === 'GET') return people.detail(request,f.schoolId,f.learner.personId);
      if (command.path === `${prefix}/${f.learner.personId}` && command.method === 'PATCH') {
        writes(command.body);
        return people.correctName({...request,body:command.body},f.schoolId,f.learner.personId);
      }
      throw new Error('Unexpected People dispatch.');
    });
    const original = await people.detail(agent.request(),f.schoolId,f.learner.personId);
    complete.mockResolvedValueOnce(discover('search_campus_people')).mockResolvedValueOnce(call('search_campus_people',{search:original.label}))
      .mockResolvedValueOnce(discover('correct_campus_person_name'))
      .mockResolvedValueOnce(call('correct_campus_person_name',{id:f.learner.personId,first_name:'Synthetic corrected',last_name:'Learner',reason:'Spelling verified in the source record'}));
    const {run,pending} = await agent.stage('Correct the campus People name using the spelling I verified.');
    expect(pending).toMatchObject({capability:'correct_campus_person_name',href:`/areas/people/participants?person_id=${f.learner.personId}`,
      input:{id:f.learner.personId,body:{current_name:original.label,expected_revision:original.revision}}});
    expect(writes).not.toHaveBeenCalled();
    expect((await people.detail(agent.request(),f.schoolId,f.learner.personId)).label).toBe(original.label);
    expect(await agent.confirm(pending.id)).toMatchObject({status:'succeeded'});
    expect(await agent.confirm(pending.id)).toMatchObject({status:'succeeded'});
    expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({idempotency_key:pending.id}));
    expect(await people.detail(agent.request(),f.schoolId,f.learner.personId)).toMatchObject({label:'Synthetic corrected Learner',revision:original.revision+1});
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
  },15000);

  async function enrollmentHarness(f: Awaited<ReturnType<typeof createClassPracticeFixture>>) {
    const { core, events, bridge } = academicParticipationTestServices(db);
    const service = new PeopleService(db,events,core,core,core,bridge);
    const people = new PeopleController(service,{} as GuardianAuthorityService);
    const participants = new ParticipationPeopleController(new ParticipationPeopleService(db,events,core,core,core,core));
    const writes = vi.fn<(body: unknown) => void>();
    const agent = await harness(f.owner,f.schoolId,'principal',request => async (capability,input,scope,_credentials,actionId) => {
      const command = capability.request!(input,scope,actionId);
      const withBody = { ...request, body:command.body };
      const student = /^\/people\/students\/([^/]+)\/(.*)$/u.exec(command.path);
      const person = /^\/schools\/[^/]+\/people\/participants\/([^/]+)$/u.exec(command.path);
      const group = /^\/schools\/[^/]+\/people\/participation-groups\/([^/]+)(?:\/(members))?$/u.exec(command.path);
      const query = Object.fromEntries(Object.entries(command.query ?? {}).map(([key,value])=>[key,String(value)]));
      try {
        if (command.path === '/people/students' && command.method === 'GET') return await people.list(request,query);
        if (command.path === '/people/enrollment-options' && command.method === 'GET') return await people.options(request,query.school_id!);
        if (command.path === `/schools/${f.schoolId}/people/participants` && command.method === 'GET') return await participants.list(request,f.schoolId,query);
        if (command.path === `/schools/${f.schoolId}/people/group-catalogue` && command.method === 'GET') return await participants.groupCatalogue(request,f.schoolId,query);
        if (command.path === `/schools/${f.schoolId}/people/participation-groups/people-check` && command.method === 'POST') {
          return await participants.groupPeople(withBody,f.schoolId);
        }
        if (command.path === `/schools/${f.schoolId}/people/participation-groups` && command.method === 'POST') {
          writes(command.body);
          return await participants.createGroup(withBody,f.schoolId);
        }
        if (group && command.method === 'GET') return await participants.groupDetail(request,f.schoolId,group[1]!,query);
        if (group?.[2] === 'members' && command.method === 'PATCH') {
          writes(command.body);
          return await participants.replace(withBody,f.schoolId,group[1]!);
        }
        if (person && command.method === 'GET') return await participants.detail(request,f.schoolId,person[1]!);
        if (command.path === '/people/enrollment-reviews/evaluate' && command.method === 'POST') return await people.evaluateIntake(withBody);
        if (command.path === '/people/enrollment-reviews/apply' && command.method === 'POST') {
          writes(command.body);
          return await people.applyReviewedIntake(withBody);
        }
        if (student?.[2] === 'enrollment-lifecycle' && command.method === 'GET') return await people.lifecycle(request,student[1]!,query.school_id!);
        if (student?.[2] === 'enrollment-change-reviews/evaluate' && command.method === 'POST') return await people.evaluateLifecycle(withBody,student[1]!);
        if (student?.[2] === 'enrollment-change-reviews/apply' && command.method === 'POST') {
          writes(command.body);
          return await people.applyReviewedLifecycle(withBody,student[1]!);
        }
      } catch (error) {
        if (error instanceof HttpException) Object.assign(error,{ appStatus:error.getStatus() });
        throw error;
      }
      throw new Error(`Unexpected enrollment dispatch ${command.method} ${command.path}.`);
    });
    return { ...agent, service, participants, writes };
  }

  it('attaches an exact canonical person with one reviewed intake and no pre-confirmation draft', async () => {
    const f = await createClassPracticeFixture(db), agent = await enrollmentHarness(f);
    const person = await db.insertInto('school_people').values({ school_id:f.schoolId,first_name:'Aarti',last_name:'Synthetic' })
      .returning(['id','revision']).executeTakeFirstOrThrow();
    const { today } = (await agent.service.options(f.owner,f.schoolId)).results[0] as {today:string};
    const options = { person_revision:person.revision, class_section_id:f.classId, term_id:f.termId, admission_number:'ATTACH-3',
      roll_number:3, enrolled_on:today };
    complete.mockResolvedValueOnce(discover('search_campus_people'))
      .mockResolvedValueOnce(call('search_campus_people',{search:'Aarti Synthetic'}))
      .mockResolvedValueOnce(discover('read_campus_person'))
      .mockResolvedValueOnce(call('read_campus_person',{id:person.id}))
      .mockResolvedValueOnce(discover('enrollment_options'))
      .mockResolvedValueOnce(call('enrollment_options',{}))
      .mockResolvedValueOnce(discover('enroll_existing_campus_person'))
      .mockResolvedValueOnce(call('enroll_existing_campus_person',{id:person.id,...options}));
    const { run,pending } = await agent.stage('Enroll our existing campus person Aarti Synthetic in Class 7A, roll 3, starting today, admission ATTACH-3.');
    expect(pending.input).toMatchObject({id:person.id,body:{learner:'Aarti Synthetic',class_name:'Class 7A',roll_number:3,enrolled_on:today}});
    expect(agent.writes).not.toHaveBeenCalled();
    const countIntakes = () => sql`SELECT id FROM people_intakes WHERE school_id=${f.schoolId}::uuid`.execute(db);
    expect((await countIntakes()).rows).toHaveLength(0);
    expect(await db.selectFrom('students').select('id').where('person_id','=',person.id).execute()).toHaveLength(0);
    const result = await agent.confirm(pending.id);
    expect(result).toMatchObject({status:'succeeded',receipt:{result:{person_id:person.id,student_id:expect.any(String)}}});
    expect(await agent.confirm(pending.id)).toEqual(result);
    expect(agent.writes).toHaveBeenCalledTimes(1);
    expect((await countIntakes()).rows).toHaveLength(1);
    const student = await db.selectFrom('students').select(['id','user_id']).where('person_id','=',person.id).executeTakeFirstOrThrow();
    expect(student.user_id).toBeNull();
    expect(await db.selectFrom('guardian_relationships').select('id').where('student_id','=',student.id).execute()).toHaveLength(0);
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
    const exact = agent.writes.mock.calls[0]![0] as {input:Record<string,unknown>;source_fingerprint:string;idempotency_key:string};
    expect(await agent.service.applyReviewedIntake(agent.request(),exact)).toMatchObject({student_id:student.id,person_id:person.id});
    await expect(agent.service.applyReviewedIntake(agent.request(),{...exact,input:{...exact.input,roll_number:4}})).rejects.toThrow('exact enrollment review');
    await expect(agent.service.evaluateIntake(f.teacher,exact.input)).rejects.toThrow('Institution-scoped school permission');
  },15000);

  it('creates a separate learner only after confirming their exact independent intake', async () => {
    const f = await createClassPracticeFixture(db), agent = await enrollmentHarness(f);
    const { today } = (await agent.service.options(f.owner,f.schoolId)).results[0] as {today:string};
    complete.mockResolvedValueOnce(discover('enrollment_options')).mockResolvedValueOnce(call('enrollment_options',{}))
      .mockResolvedValueOnce(discover('enroll_new_campus_learner'))
      .mockResolvedValueOnce(call('enroll_new_campus_learner',{first_name:'New',last_name:'Synthetic Learner',
        class_section_id:f.classId,term_id:f.termId,admission_number:'INTAKE-3',roll_number:3,enrolled_on:today}));
    const { pending } = await agent.stage('Create a new learner named New Synthetic Learner in 7A, admission INTAKE-3 and roll 3 from today.');
    expect(pending.input).toMatchObject({body:{learner:'New Synthetic Learner',class_name:'Class 7A',admission_number:'INTAKE-3'}});
    const learner = () => db.selectFrom('students').select(['id','person_id','user_id']).where('school_id','=',f.schoolId)
      .where('admission_number','=','INTAKE-3').executeTakeFirst();
    expect(await learner()).toBeUndefined();
    const receipt = await agent.confirm(pending.id);
    expect(receipt.status).toBe('succeeded');
    const created = await learner();
    expect(created).toMatchObject({id:expect.any(String),person_id:expect.any(String),user_id:null});
    expect(receipt.receipt).toMatchObject({result:{student_id:created!.id,person_id:created!.person_id}});
    expect(await agent.confirm(pending.id)).toEqual(receipt);
    expect(agent.writes).toHaveBeenCalledTimes(1);
  },15000);

  it('creates one dated participation group through the owner and reads real membership without assigning permission', async () => {
    const f = await createClassPracticeFixture(db), agent = await enrollmentHarness(f);
    complete.mockResolvedValueOnce(discover('search_campus_people'))
      .mockResolvedValueOnce(call('search_campus_people',{search:'Sana'}))
      .mockResolvedValueOnce(discover('create_campus_participation_group'))
      .mockResolvedValueOnce(call('create_campus_participation_group',{name:'Synthetic debate club',person_ids:[f.learner.personId],starts_on:f.date}));
    const { pending } = await agent.stage('Create a participation group called Synthetic debate club with Sana starting today.');
    expect(pending.input).toMatchObject({body:{name:'Synthetic debate club',people:['Sana'],starts_on:f.date}});
    expect((await agent.participants.groups(agent.request(),f.schoolId,{search:'Synthetic debate club'})).results).toHaveLength(0);
    expect(agent.writes).not.toHaveBeenCalled();
    const confirmed = await agent.confirm(pending.id);
    expect(confirmed).toMatchObject({status:'succeeded',receipt:{result:{id:expect.any(String),name:'Synthetic debate club',revision:1}}});
    expect(await agent.confirm(pending.id)).toEqual(confirmed);
    const groupId = (confirmed.receipt as {result:{id:string}}).result.id;
    const current = await agent.participants.groupDetail(agent.request(),f.schoolId,groupId,{});
    expect(current.members).toMatchObject([{person_id:f.learner.personId,label:'Sana'}]);
    const available = availableCapabilities({userId:f.owner.id,schoolId:f.schoolId,portal:'principal',permissions:['sis.manage'],
      institutionPermissions:['sis.manage'],studentId:null,timezone:'UTC'});
    const read = available.find(item=>item.name==='read_campus_group');
    const history = await agent.participants.groupHistory(agent.request(),f.schoolId,groupId,{});
    expect(read?.sourceProjection?.(current,{id:groupId,kind:'participation'}, {userId:f.owner.id,schoolId:f.schoolId,portal:'principal',
      permissions:['sis.manage'],studentId:null,timezone:'UTC'})).toMatchObject({id:groupId,members:[{person_id:f.learner.personId,label:'Sana'}]});
    expect(history.results).toMatchObject([{person_id:f.learner.personId}]);
    const roles = await db.selectFrom('school_memberships').select('role').where('user_id','=',f.learner.actor.id).where('school_id','=',f.schoolId).execute();
    expect(roles).toEqual([{role:'student'}]);
    const exact = agent.writes.mock.calls[0]![0] as Record<string,unknown>;
    await db.updateTable('school_people').set({revision:2}).where('id','=',f.learner.personId).execute();
    await expect(agent.participants.createGroup(agent.request({...exact,idempotency_key:randomUUID()}),f.schoolId)).rejects.toThrow('selected person changed');
    expect((await agent.participants.groups(agent.request(),f.schoolId,{search:'Synthetic debate club'})).results).toHaveLength(1);
  },15000);

  it('reviews both dated group rosters before replacing membership and retains the prior roster history',async()=>{
    const f = await createClassPracticeFixture(db), agent = await enrollmentHarness(f);
    const previousDay = new Date(Date.now()-86400000).toISOString().slice(0,10);
    const group = await agent.participants.createGroup(agent.request({ name:'Synthetic chess club',person_ids:[f.learner.personId],
      starts_on:previousDay,idempotency_key:randomUUID() }),f.schoolId);
    complete.mockResolvedValueOnce(discover('search_campus_groups')).mockResolvedValueOnce(call('search_campus_groups',{search:'Synthetic chess club'}))
      .mockResolvedValueOnce(discover('read_campus_group')).mockResolvedValueOnce(call('read_campus_group',{id:group.id,kind:'participation'}))
      .mockResolvedValueOnce(discover('search_campus_people'))
      .mockResolvedValueOnce(call('search_campus_people',{search:'Asha'}))
      .mockResolvedValueOnce(discover('replace_campus_group_members'))
      .mockResolvedValueOnce(call('replace_campus_group_members',{id:group.id,person_ids:[f.secondLearner.personId],effective_on:f.date}));
    const { pending,run } = await agent.stage('Replace the Synthetic chess club roster with Asha effective today.');
    expect(pending.input).toMatchObject({body:{group:'Synthetic chess club',previous_members:['Sana'],new_members:['Asha'],effective_on:f.date}});
    expect(agent.writes).not.toHaveBeenCalled();
    expect((await agent.participants.groupDetail(agent.request(),f.schoolId,group.id,{})).members).toMatchObject([{person_id:f.learner.personId}]);
    expect(await agent.confirm(pending.id)).toMatchObject({status:'succeeded',receipt:{result:{id:group.id,revision:group.revision+1}}});
    expect((await agent.participants.groupDetail(agent.request(),f.schoolId,group.id,{})).members).toMatchObject([{person_id:f.secondLearner.personId}]);
    expect((await agent.participants.groupHistory(agent.request(),f.schoolId,group.id,{})).results).toEqual(expect.arrayContaining([
      expect.objectContaining({person_id:f.learner.personId,ends_on:previousDay}),
      expect.objectContaining({person_id:f.secondLearner.personId,starts_on:f.date,ends_on:null}),
    ]));
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
  },15000);

  it('moves and then ends one current enrollment, while rejecting a stale owner fingerprint and preserving previous placement', async () => {
    const f = await createClassPracticeFixture(db), agent = await enrollmentHarness(f);
    const destination = await db.insertInto('class_sections').values({ school_id:f.schoolId,academic_year:'2026-27',grade:'7',section:'B' })
      .returning('id').executeTakeFirstOrThrow();
    const lifecycle = await agent.service.lifecycle(f.owner,f.learner.id,f.schoolId);
    const current = lifecycle.current as {id:string;revision:number};
    const exact = { school_id:f.schoolId,student_id:f.learner.id,expected_enrollment_id:current.id,expected_revision:current.revision,
      effective_on:lifecycle.today,reason:'Move after checking the placement',action:'move_class',
      target_class_section_id:destination.id,target_term_id:f.termId,roll_number:4 };
    const checked = await agent.service.evaluateLifecycle(f.owner,f.learner.id,exact);
    expect(checked.state).toBe('ready');
    if (checked.state !== 'ready') throw new Error(checked.reason);
    const commandId = randomUUID();
    await db.updateTable('class_sections').set({section:'C'}).where('id','=',destination.id).execute();
    await expect(agent.service.applyReviewedLifecycle(agent.request(),f.learner.id,{input:exact,source_fingerprint:checked.source_fingerprint,idempotency_key:commandId}))
      .rejects.toThrow('exact enrollment review');
    expect(await db.selectFrom('student_enrollment_change_reviews').select('id').where('id','=',commandId).execute()).toHaveLength(0);
    await db.updateTable('class_sections').set({section:'B'}).where('id','=',destination.id).execute();
    complete.mockResolvedValueOnce(discover('find_enrolled_learners'))
      .mockResolvedValueOnce(call('find_enrolled_learners',{search:'Sana'}))
      .mockResolvedValueOnce(discover('read_learner_enrollment'))
      .mockResolvedValueOnce(call('read_learner_enrollment',{id:f.learner.id}))
      .mockResolvedValueOnce(discover('enrollment_options'))
      .mockResolvedValueOnce(call('enrollment_options',{}))
      .mockResolvedValueOnce(discover('move_learner_class'))
      .mockResolvedValueOnce(call('move_learner_class',{id:f.learner.id,enrollment_id:current.id,enrollment_revision:current.revision,
        effective_on:lifecycle.today,reason:exact.reason,target_class_section_id:destination.id,target_term_id:f.termId,roll_number:4}));
    const {pending,run} = await agent.stage('Move Sana to Class 7B today at roll 4. Reason: move after checking the placement.');
    expect(pending.input).toMatchObject({body:{learner:'Sana',current_class:'Class 7A',destination_class:'Class 7B',destination_roll:4,
      impact:{attendance_registers:0,assessments:0}}});
    expect(agent.writes).not.toHaveBeenCalled();
    expect(await db.selectFrom('student_enrollment_change_reviews').select('id').where('school_id','=',f.schoolId).execute()).toHaveLength(0);
    const moved = await agent.confirm(pending.id);
    expect(moved).toMatchObject({status:'succeeded',receipt:{result:{student_id:f.learner.id,action:'move_class'}}});
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
    const successor = (await agent.service.lifecycle(f.owner,f.learner.id,f.schoolId)).current as {id:string;revision:number};
    expect(successor.id).not.toBe(current.id);
    complete.mockResolvedValueOnce(discover('find_enrolled_learners'))
      .mockResolvedValueOnce(call('find_enrolled_learners',{search:'Sana'}))
      .mockResolvedValueOnce(discover('read_learner_enrollment'))
      .mockResolvedValueOnce(call('read_learner_enrollment',{id:f.learner.id}))
      .mockResolvedValueOnce(discover('end_learner_enrollment'))
      .mockResolvedValueOnce(call('end_learner_enrollment',{id:f.learner.id,enrollment_id:successor.id,enrollment_revision:successor.revision,
        effective_on:lifecycle.today,action:'transfer_out',reason:'Family verified the transfer'}));
    const next = await agent.stage('Record Sana’s transfer out today. Family verified the transfer.');
    expect(next.pending.input).toMatchObject({body:{current_class:'Class 7B',action:'transfer_out'}});
    expect(await agent.confirm(next.pending.id)).toMatchObject({status:'succeeded',receipt:{result:{action:'transfer_out',enrollment_id:null}}});
    const finished = await agent.service.lifecycle(f.owner,f.learner.id,f.schoolId);
    expect(finished.current).toBeNull();
    expect(finished.history.map(row => (row as {exit_kind:string}).exit_kind).sort()).toEqual(['class_move','transferred_out']);
  },20000);

  it('stages a current-learner instalment proposal, then sends it once without recording money', async () => {
    const f = await createFinanceArrangementsFixture(db), finance = new FinanceArrangementsController(f.arrangements,f.reads);
    const ledger = new OperationsService(db,createStaffCoverageReconciliationTestDouble());
    const fee = new FeeReviewService(db,ledger,new NativeFeeReviewsModel(f.core,f.core,new CoordinationConfigurationService(f.core),f.core,f.core),f.core);
    const writes = vi.fn();
    const agent = await harness(f.guardian,f.schoolId,'parent',request => async (capability,input,scope,_credentials,actionId) => {
      const command = capability.request!(input,scope,actionId);
      if (command.path === `/schools/${f.schoolId}/fees/workspace` && command.method === 'GET') {
        expect(command.query?.student_id).toBe(f.learner.id);
        return fee.workspace(f.guardian,f.schoolId,f.learner.id);
      }
      if (command.path === `/schools/${f.schoolId}/fees/arrangements/workspace` && command.method === 'GET') {
        expect(command.query).toEqual({student_id:f.learner.id,invoice_id:f.invoiceId});
        return finance.workspace(request,f.schoolId,f.learner.id,f.invoiceId);
      }
      if (command.path === `/schools/${f.schoolId}/fees/invoices/${f.invoiceId}/arrangements/request` && command.method === 'POST') {
        writes(command.body);
        return finance.request(request,f.schoolId,f.invoiceId,command.body);
      }
      throw new Error('Unexpected Finance dispatch.');
    },f.learner.id);
    const {schedule} = await f.input();
    complete.mockResolvedValueOnce(discover('fee_workspace')).mockResolvedValueOnce(call('fee_workspace',{}))
      .mockResolvedValueOnce(discover('request_fee_instalments'))
      .mockResolvedValueOnce(call('request_fee_instalments',{id:f.invoiceId,schedule,note:'Please review these dates.'}));
    const {run,pending} = await agent.stage('Request instalments for the outstanding invoice in my current learner’s fees.');
    expect(pending.input).toMatchObject({id:f.invoiceId,body:{schedule,balance_paise:3000000,reviewer:expect.any(String)}});
    expect(writes).not.toHaveBeenCalled();
    expect((await f.account()).requests).toHaveLength(0);
    expect(await agent.confirm(pending.id)).toMatchObject({status:'succeeded'});
    expect(await agent.confirm(pending.id)).toMatchObject({status:'succeeded'});
    expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({command_id:pending.id,request_id:pending.id}));
    expect((await f.account()).requests).toMatchObject([{id:pending.id,status:'pending'}]);
    expect(await db.selectFrom('fee_payments').select('id').where('invoice_id','=',f.invoiceId).execute()).toHaveLength(0);
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
  },18000);

  it('finds the named Finance reviewer’s request and records only their exact confirmed decision', async () => {
    const f = await createFinanceArrangementsFixture(db), finance = new FinanceArrangementsController(f.arrangements, f.reads);
    const input = await f.input();
    await f.run(() => f.arrangements.request(f.guardian, f.schoolId, f.invoiceId, input));
    const writes = vi.fn(), { request_id } = input;
    expect((await f.run(() => f.reads.work(f.otherTeacher, f.schoolId))).needs_me).toEqual([]);
    const agent = await harness(f.owner, f.schoolId, 'principal', request => async (capability, args, scope, _credentials, actionId) => {
      const command = capability.request!(args, scope, actionId);
      if (command.path === '/workspace' && command.method === 'GET') {
        expect(command.query).toEqual({ projection_only: '1' });
        const work = await f.reads.work(f.owner, f.schoolId);
        return { context: { actor_user_id: f.owner.id, institution_id: f.schoolId, environment: { kind: 'live' } },
          freshness: { state: 'current' }, work: { items: work.needs_me.map(item => financeArrangementWork(item, 'needs_me', new Date(), 'UTC')) } };
      }
      if (command.path === `/schools/${f.schoolId}/fees/arrangements/workspace` && command.method === 'GET') {
        expect(command.query).toEqual({ invoice_id: f.invoiceId });
        return finance.workspace(request, f.schoolId, undefined, f.invoiceId);
      }
      if (command.path === `/schools/${f.schoolId}/fees/arrangements/${request_id}/decision` && command.method === 'POST') {
        writes(command.body);
        return finance.decide(request, f.schoolId, request_id, command.body);
      }
      throw new Error('Unexpected Finance review dispatch.');
    });
    complete.mockResolvedValueOnce(discover('find_fee_instalment_reviews')).mockResolvedValueOnce(call('find_fee_instalment_reviews', {}))
      .mockResolvedValueOnce(discover('decide_fee_instalments')).mockResolvedValueOnce(call('decide_fee_instalments', {
        id: f.invoiceId, request_id, decision: 'approved', response: 'These are the dates I approve.',
      }));
    const { pending, run } = await agent.stage('Approve the fee instalment proposal currently assigned to me.');
    expect(pending).toMatchObject({ capability: 'decide_fee_instalments', input: { id: f.invoiceId, request_id,
      body: { decision: 'approved', response: 'These are the dates I approve.', schedule: input.schedule } } });
    expect(writes).not.toHaveBeenCalled();
    expect((await f.run(() => f.account())).requests[0]?.status).toBe('pending');
    const result = await agent.confirm(pending.id);
    expect(result).toMatchObject({ status: 'succeeded', receipt: { result: { request_id, invoice_id: f.invoiceId, decision: 'approved', revision: 2 } } });
    expect(await agent.confirm(pending.id)).toMatchObject({ status: 'succeeded' });
    expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ command_id: pending.id, expected_revision: 1, decision: 'approved' }));
    expect((await f.run(() => f.account())).requests[0]?.status).toBe('approved');
    expect(await db.selectFrom('fee_payments').select('id').where('invoice_id', '=', f.invoiceId).execute()).toEqual([]);
    expect((await agent.detail(run))?.action?.status).toBe('succeeded');
  }, 18000);

  it('keeps an uncorrelated withdrawal result uncertain after dispatch and never retries that effect', async () => {
    const f = await createFinanceArrangementsFixture(db), finance = new FinanceArrangementsController(f.arrangements, f.reads);
    const ledger = new OperationsService(db, createStaffCoverageReconciliationTestDouble());
    const fee = new FeeReviewService(db, ledger, new NativeFeeReviewsModel(f.core, f.core, new CoordinationConfigurationService(f.core), f.core, f.core), f.core);
    const input = await f.input();
    await f.run(() => f.arrangements.request(f.guardian, f.schoolId, f.invoiceId, input));
    const writes = vi.fn(), { request_id } = input;
    const agent = await harness(f.guardian, f.schoolId, 'parent', request => async (capability, args, scope, _credentials, actionId) => {
      const command = capability.request!(args, scope, actionId);
      if (command.path === `/schools/${f.schoolId}/fees/workspace` && command.method === 'GET') {
        expect(command.query?.student_id).toBe(f.learner.id);
        return fee.workspace(f.guardian, f.schoolId, f.learner.id);
      }
      if (command.path === `/schools/${f.schoolId}/fees/arrangements/workspace` && command.method === 'GET') {
        expect(command.query).toEqual({ invoice_id: f.invoiceId, student_id: f.learner.id });
        return finance.workspace(request, f.schoolId, f.learner.id, f.invoiceId);
      }
      if (command.path === `/schools/${f.schoolId}/fees/arrangements/${request_id}/withdraw` && command.method === 'POST') {
        writes(command.body);
        const result = await finance.withdraw(request, f.schoolId, request_id, command.body);
        return { ...result, request_id: randomUUID() };
      }
      throw new Error('Unexpected Finance withdrawal dispatch.');
    }, f.learner.id);
    complete.mockResolvedValueOnce(discover('fee_workspace')).mockResolvedValueOnce(call('fee_workspace', {}))
      .mockResolvedValueOnce(discover('read_invoice_instalments')).mockResolvedValueOnce(call('read_invoice_instalments', { id: f.invoiceId }))
      .mockResolvedValueOnce(discover('withdraw_fee_instalments')).mockResolvedValueOnce(call('withdraw_fee_instalments', { id: f.invoiceId, request_id }));
    const { pending, run } = await agent.stage('Withdraw my pending instalment request for this fee invoice.');
    expect(writes).not.toHaveBeenCalled();
    expect(await agent.confirm(pending.id)).toMatchObject({ status: 'uncertain' });
    expect(await agent.confirm(pending.id)).toMatchObject({ status: 'uncertain' });
    expect(writes).toHaveBeenCalledExactlyOnceWith({ command_id: pending.id, expected_revision: 1 });
    expect((await f.run(() => f.account())).requests[0]?.status).toBe('withdrawn');
    expect((await agent.detail(run))?.action?.status).toBe('uncertain');
  }, 18000);

  it('uses a passive Finance quote then appends one attested charge correction with no refund', async () => {
    const f = await createFinanceArrangementsFixture(db);
    const ledger = new OperationsService(db, createStaffCoverageReconciliationTestDouble());
    const fee = new FeeReviewService(db, ledger, new NativeFeeReviewsModel(f.core, f.core, new CoordinationConfigurationService(f.core), f.core, f.core), f.core);
    const corrections = new FeeCorrectionsController(new FeeCorrectionsService(db, f.core, f.core, f.core, f.core));
    const writes = vi.fn(), previews = vi.fn();
    const agent = await harness(f.owner, f.schoolId, 'principal', request => async (capability, args, scope, _credentials, actionId) => {
      const command = capability.request!(args, scope, actionId), base = `/schools/${f.schoolId}/fees`;
      if (command.path === `${base}/workspace` && command.method === 'GET') return fee.workspace(f.owner, f.schoolId);
      const withBody = { ...request, body: command.body };
      if (command.path === `${base}/corrections/preview` && command.method === 'POST') {
        previews(command.body);
        return corrections.preview(withBody, f.schoolId);
      }
      if (command.path === `${base}/corrections` && command.method === 'POST') {
        writes(command.body);
        return corrections.apply(withBody, f.schoolId);
      }
      throw new Error('Unexpected charge correction dispatch.');
    });
    const change = { kind: 'amend', amount_paise: 2900000 };
    complete.mockResolvedValueOnce(discover('fee_workspace')).mockResolvedValueOnce(call('fee_workspace', {}))
      .mockResolvedValueOnce(discover('correct_posted_fee_charge')).mockResolvedValueOnce(call('correct_posted_fee_charge', {
        id: f.invoiceId, change, reason: 'The posted amount had an extra amount recorded in error.',
      }));
    const recorded = () => db.selectFrom('fee_invoice_corrections').select('id').where('school_id', '=', f.schoolId).execute();
    const { pending } = await agent.stage('Correct this posted fee amount because I found a recording error.');
    expect(pending).toMatchObject({ capability: 'correct_posted_fee_charge', input: { id: f.invoiceId, body: {
      before: { amount_paise: 3000000 }, after: { amount_paise: 2900000 },
    } } });
    expect(previews).toHaveBeenCalledWith({ selection: { invoice_ids: [f.invoiceId] }, change });
    expect(writes).not.toHaveBeenCalled();
    expect(await recorded()).toEqual([]);
    expect(await agent.confirm(pending.id)).toMatchObject({ status: 'succeeded', receipt: { result: { correction_id: pending.id, invoice_ids: [f.invoiceId] } } });
    expect(await agent.confirm(pending.id)).toMatchObject({ status: 'succeeded' });
    expect(writes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ correction_id: pending.id, attested_recording_error: true }));
    expect(await recorded()).toEqual([{ id: pending.id }]);
    expect((await fee.workspace(f.owner, f.schoolId)).invoices[0]).toMatchObject({
      amount_paise: 3000000, effective_amount_paise: 2900000, balance_paise: 2900000,
    });
    expect(await db.selectFrom('fee_refunds').select('id').where('invoice_id', '=', f.invoiceId).execute()).toEqual([]);
  }, 18000);
});

it('ranks exact discovered tools without offering institution-only People access from an assigned resource', () => {
  const teacher = { userId:randomUUID(),schoolId:randomUUID(),portal:'teacher' as const,studentId:null,permissions:['ai.use','sis.manage'],timezone:'UTC' };
  expect(availableCapabilities({...teacher,institutionPermissions:[]}).some(cap=>cap.name==='search_campus_people')).toBe(false);
  const available=availableCapabilities({...teacher,institutionPermissions:['sis.manage']});
  expect(findCapabilities('correct campus person contact',available)[0]?.name).toBe('correct_campus_person_contact');
});
