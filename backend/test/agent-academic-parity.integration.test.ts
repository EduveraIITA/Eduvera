import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { CAPABILITIES, type AgentScope } from '../src/agent/catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { TeachingSessionsController } from '../src/teaching-sessions/teaching-sessions.controller.js';
import { createTeachingSessionFixture, teachingSessionServices } from './teaching-sessions.test-support.js';
import { examAmendmentFixture } from './exam-amendments.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const complete = vi.hoisted(() => vi.fn<Providers.AgentModel['complete']>());
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'teaching-parity-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

function modelCall(name: string, args: Record<string, unknown>): Providers.ModelReply {
  return { text: '', calls: [{ id: randomUUID(), name, arguments: args }] };
}

describe.runIf(isolated)('Assistant academic parity through bound Teaching Session APIs', () => {
  let db: DatabaseService;
  const agents: AgentService[] = [];
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'teaching-parity-fixture');
  });
  beforeEach(() => {
    complete.mockReset();
    complete.mockResolvedValue({ text: 'I checked the teaching source.', calls: [] });
  });
  afterEach(() => {
    for (const agent of agents.splice(0)) agent.onModuleDestroy();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.destroy();
  });

  async function fixture(date?: string) {
    const data = await createTeachingSessionFixture(db,date ? { date } : undefined);
    const owner = teachingSessionServices(db, data.core).sessions;
    const controller = new TeachingSessionsController(owner);
    await data.allowClass();
    const aiRole = await data.roles.save(data.owner, data.schoolId, {
      name: 'Fictional teaching Assistant access', context_kind: 'class', permissions: ['ai.use','timetable.view'],
    });
    await data.roles.assign(data.owner, data.schoolId, {
      role_id: aiRole.id, staff_profile_id: data.teacherProfile.id, scope_id: data.classId, starts_on: new Date().toISOString().slice(0,10),
    });
    const exact = (await owner.list(data.teacher, data.date, undefined, true)).items[0]!;
    const live = liveSessionExecutionEnvironment(data.schoolId);
    const sessionHash = randomUUID(), now = new Date();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', data.teacher.id).execute();
    await db.insertInto('auth_sessions').values({
      token_hash: sessionHash, user_id: data.teacher.id, active_school_id: data.schoolId, csrf_token: randomUUID(),
      created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 300_000), ip_hash: null,
    }).execute();
    const request = (body: unknown = {}): AuthenticatedRequest => ({
      authUser: data.teacher, body, requestId: randomUUID(), ip: '127.0.0.1', sessionHash, cookies: {},
      headers: {}, executionEnvironment: live.environment, executionEnvironmentView: live.view,
    }) as AuthenticatedRequest;
    const writes = vi.fn();
    const dispatch = vi.fn<AgentGateway['dispatch']>(async (capability, input, scope, _credentials, actionId) => {
      expect(scope.userId).toBe(data.teacher.id);
      const command = capability.request!(input, scope, actionId);
      if (command.method === 'GET' && command.path === '/day-plans/teacher/summary') {
        expect(command.query?.school_id).toBe(data.schoolId);
        if (typeof command.query?.start !== 'string' || typeof command.query?.end !== 'string') throw new Error('Expected an exact timetable window.');
        return data.dayPlans.teacherSummary(data.teacher,data.schoolId,command.query.start,command.query.end);
      }
      const checkedDate = String(command.query?.date);
      expect(checkedDate).toBe(data.date);
      const [id, action] = command.path.slice('/learning/sessions'.length + 1).split('/');
      if (command.method === 'GET') {
        expect(command.query?.projection_only).toBe('1');
        if (!id) return controller.list(request(), checkedDate,
          typeof command.query?.page === 'number' ? String(command.query.page) : undefined, '1');
        expect(id).toBe(exact.id);
        return controller.detail(request(), id, checkedDate, undefined, '1');
      }
      expect(id).toBe(exact.id);
      writes(command);
      if (command.method === 'PUT' && action === 'lesson') return controller.save(request(), id!, checkedDate, command.body);
      if (command.method === 'POST' && action === 'materials') return controller.material(request(), id!, checkedDate, command.body);
      throw new Error('This fixture admits only the current owning Teaching Session API.');
    });
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db, new RolesService(db), data.school, { dispatch } as unknown as AgentGateway, memory);
    agents.push(agent);
    const api = new AgentController(agent, memory), { id: thread } = await api.create(request({ portal: 'teacher' }));
    const review = async (tool: string, fields: Record<string, unknown>) => {
      complete.mockResolvedValueOnce(modelCall('find_tools', { query: 'scheduled teaching sessions timetable lesson preparation report coverage or resource' }))
        .mockResolvedValueOnce(modelCall('scheduled_teaching_sessions', { date: data.date }))
        .mockResolvedValueOnce(modelCall(tool, { record_id: exact.id, date: data.date, ...fields }));
      const { run_id } = await api.send(request({ question: 'Work on the fictional teaching lesson in my schedule.', client_id: randomUUID() }), thread);
      return vi.waitFor(async () => {
        const { runs } = await api.detail(request(), thread);
        const run = runs.find(item => item.id === run_id);
        expect(run?.action?.status).toBe('pending');
        return run!.action!;
      }, { timeout: 5000 });
    };
    return { ...data, controller, exact, owner, api, thread, request, review, writes,
      stored: () => db.selectFrom('teaching_sessions').selectAll().where('school_id', '=', data.schoolId).execute(),
      confirm: (id: string) => api.decide(request({ decision: 'confirm' }), thread, id) };
  }

  it('previews exact notes, saves preparation once after confirmation and leaves the attendance register alone', async () => {
    const f = await fixture();
    const preparation = 'Private plan for the fictional programming class.';
    const action = await f.review('save_teaching_preparation', { preparation });
    expect(action).toMatchObject({
      contract: { control: 'approval', confirmation_label: 'Save lesson preparation' },
      input: { source: { expected_revision: 0 }, body: { preparation, date: f.date, state: 'prepared' } },
    });
    expect(await f.stored()).toHaveLength(0);
    expect(f.writes).not.toHaveBeenCalled();
    const result = await f.confirm(action.id);
    expect(result).toMatchObject({ status: 'succeeded', receipt: { result: { id: f.exact.id, revision: 1, state: 'prepared' } } });
    expect(await f.confirm(action.id)).toEqual(result);
    expect(f.writes).toHaveBeenCalledTimes(1);
    expect(f.writes.mock.calls[0]?.[0]).toMatchObject({ body: { command_id: action.id, source_fingerprint: f.exact.source_fingerprint } });
    expect(await f.stored()).toEqual([expect.objectContaining({ id: f.exact.id, revision: 1, preparation })]);
    const learner = await f.owner.detail(f.learner.actor, f.exact.id, f.date, undefined, true);
    expect(learner.lesson).toMatchObject({ state: 'empty' });
    expect(JSON.stringify(learner)).not.toContain(preparation);
    expect(await db.selectFrom('attendance_registers').select('id').where('school_id', '=', f.schoolId).execute()).toHaveLength(0);
  });

  it('leaves a competing preparation untouched and never sends the stale review', async () => {
    const f = await fixture();
    const action = await f.review('save_teaching_preparation', { preparation: 'Superseded draft for fictional class.' });
    await f.owner.save(f.teacher, f.exact.id, f.date, { command_id: randomUUID(), expected_revision: 0,
      source_fingerprint: f.exact.source_fingerprint, state: 'prepared', preparation: 'A different preparation became current.' });
    expect(await f.confirm(action.id)).toMatchObject({ status: 'stale' });
    expect(f.writes).not.toHaveBeenCalled();
    expect(await f.stored()).toEqual([expect.objectContaining({ revision: 1, preparation: 'A different preparation became current.' })]);
  });

  it('requires review before adding the exact resource text with its selected audience', async () => {
    const f = await fixture();
    const body = 'Exercise: give two examples of an iteration.';
    const action = await f.review('add_teaching_resource', { title: 'Iteration exercise', kind: 'text', body, shared: true });
    expect(action).toMatchObject({ contract: { control: 'approval' }, input: { body: { title: 'Iteration exercise', body, shared: true } } });
    expect(await f.stored()).toHaveLength(0);
    expect(await f.confirm(action.id)).toMatchObject({ status: 'succeeded', receipt: { result: { material_id: action.id, shared: true } } });
    const learner = await f.owner.detail(f.learner.actor, f.exact.id, f.date, undefined, true);
    expect(learner.materials).toEqual([expect.objectContaining({ id: action.id, title: 'Iteration exercise', body, shared: true })]);
    expect(f.writes).toHaveBeenCalledTimes(1);
  });

  it('reports explicitly supplied coverage after the class without recording attendance', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0,10);
    const f = await fixture(yesterday);
    const topic = 'Loops and conditions', learner_notes = 'Review the first two loop examples.';
    const action = await f.review('report_teaching_coverage', { topic, learner_notes });
    expect(action).toMatchObject({ input: { body: { state: 'reported', topic, learner_notes } } });
    expect(await f.stored()).toHaveLength(0);
    expect(await f.confirm(action.id)).toMatchObject({ status: 'succeeded', receipt: { result: { state: 'reported', revision: 1 } } });
    expect((await f.owner.detail(f.learner.actor,f.exact.id,f.date,undefined,true)).lesson).toMatchObject({ state: 'reported', topic, learner_notes });
    expect(await db.selectFrom('attendance_registers').select('id').where('school_id', '=', f.schoolId).execute()).toHaveLength(0);
  });

  it('keeps the assigned teaching summary readable through the exact timetable owner', async () => {
    const f = await fixture();
    complete.mockResolvedValueOnce(modelCall('find_tools', { query: 'summarize my teaching timetable year periods' }))
      .mockResolvedValueOnce(modelCall('teaching_timetable_summary', { start: f.date, end: f.date }))
      .mockImplementationOnce(messages => {
        const result = messages.findLast(message => message.role === 'tool' && message.name === 'teaching_timetable_summary');
        expect(JSON.parse(result!.content)).toMatchObject({ data: { start: f.date, end: f.date, totals: { periods: 1 } } });
        return Promise.resolve({ text: 'You have one scheduled teaching period on the selected date.', calls: [] });
      });
    const { run_id } = await f.api.send(f.request({ question: 'Summarize my teaching timetable for that date.', client_id: randomUUID() }), f.thread);
    await vi.waitFor(async () => {
      const run = (await f.api.detail(f.request(),f.thread)).runs.find(item => item.id === run_id);
      expect(run).toMatchObject({ status: 'completed', answer: 'You have one scheduled teaching period on the selected date.',
        evidence: [expect.objectContaining({ capability: 'teaching_timetable_summary' })] });
    });
    expect(f.writes).not.toHaveBeenCalled();
    expect(await f.stored()).toHaveLength(0);
  });

  it('binds scheduled exam dates to the selected learner and projects authorized readiness without conflict labels', async () => {
    const f = await examAmendmentFixture(db);
    const date = f.day(2), { schoolId } = f;
    const scope: AgentScope = { userId: f.guardian.id, schoolId, portal: 'parent', studentId: f.student.id, permissions: [], timezone: 'UTC' };
    const dates = CAPABILITIES.find(item => item.name === 'scheduled_assessment_dates')!;
    const query = { from: date, to: date };
    expect(() => dates.schema.parse({ ...query, student_id: randomUUID() })).toThrow();
    expect(dates.request!(query,scope)).toEqual({ method: 'GET', path: `/schools/${schoolId}/assessments/calendar`,
      query: { ...query, student_id: f.student.id, academic_context: 'offering_v1' } });
    const calendar = await f.run(() => f.assessments.calendar({ ...f.guardian, active_school_id: schoolId },schoolId,date,date,f.student.id,'offering_v1'));
    expect(dates.sourceProjection!(JSON.parse(JSON.stringify(calendar)),query,scope)).toMatchObject({ total: 1,
      items: [expect.objectContaining({ id: f.assessment.id, date, title: f.assessment.title })] });
    const readiness = CAPABILITIES.find(item => item.name === 'exam_schedule_readiness')!;
    const staffScope: AgentScope = { ...scope, userId: f.invigilator.id, portal: 'teacher', studentId: null };
    const raw = await f.run(() => f.operations.readiness(f.invigilator,schoolId,f.assessment.id));
    expect(readiness.sourceProjection!(raw,{ id: f.assessment.id },staffScope)).toMatchObject({
      candidate_count: 1, accepted_invigilator_count: 1, can_schedule: true,
    });
    await expect(f.run(() => f.operations.readiness(f.alternate,schoolId,f.assessment.id))).rejects.toThrow('not assigned');
  });
});
