import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { attendanceParityCapabilities } from '../src/agent/attendance-parity-catalogue.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { ActivityAttendanceController } from '../src/attendance/activity-attendance.controller.js';
import { ActivityAttendanceService } from '../src/attendance/activity-attendance.service.js';
import { AcademicParticipationBridge } from '../src/attendance/academic-participation-bridge.service.js';
import { AcademicParticipationEffects } from '../src/attendance/academic-participation-effects.service.js';
import { ActivityAttendanceWorkspaceService } from '../src/attendance/activity-attendance-workspace.service.js';
import { ResponsibilityAttendanceRepository } from '../src/attendance/responsibility-attendance.repository.js';
import { AttendanceModelService } from '../src/attendance-model/attendance-model.service.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { createLiveExecutionEnvironment } from '../src/campus-model-core/execution-environment.runtime.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ProgressiveSetupService } from '../src/institution-activation/progressive-setup.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import type { ActivityPlanningService } from '../src/schedule-planning/activity-planning.service.js';
import { SchoolService } from '../src/school/school.service.js';
import { academicRequest, createAcademicOfferingFixture } from './academic-offering-cycle.test-support.js';
import { type classPracticeServices, createClassPracticeFixture } from './class-practice.test-support.js';
import { createStaffCoverageReconciliationTestDouble } from './staff-coverage-reconciliation.test-support.js';
import { createTeachingSessionFixture } from './teaching-sessions.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const complete = vi.hoisted(() => vi.fn<Providers.AgentModel['complete']>());
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'attendance-parity-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const modelCall = (name: string, args: Record<string, unknown>): Providers.ModelReply =>
  ({ text: '', calls: [{ name, id: randomUUID(), arguments: args }] });
const emptyAnswer = { text: 'I checked the current Attendance records.', calls: [] };

type AttendanceFixture = Pick<ReturnType<typeof classPracticeServices>, 'core' | 'events'> & { planning: ActivityPlanningService };

function attendanceOwners(db: DatabaseService, { core, events, planning }: AttendanceFixture) {
  const attendance = new ActivityAttendanceService(db, core, core, core, core, core);
  const academic = new AcademicParticipationBridge(db, attendance);
  const sessions = new AttendanceModelService(db, events, attendance, academic, core, core);
  const school = new SchoolService(db, events, createStaffCoverageReconciliationTestDouble(), core,
    undefined, undefined, undefined, academic);
  new AcademicParticipationEffects(attendance, school, sessions, events);
  const workspace = new ActivityAttendanceWorkspaceService(db, planning, attendance, sessions,
    new ResponsibilityAttendanceRepository(db), academic);
  return { attendance, workspace, controller: new ActivityAttendanceController(attendance, workspace), school };
}

describe.runIf(isolated)('Assistant Attendance through the owning registers', () => {
  let db: DatabaseService;
  const agents: AgentService[] = [];
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'attendance-parity-fixture');
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
  });
  beforeEach(() => { complete.mockReset(); complete.mockResolvedValue(emptyAnswer); });
  afterEach(() => { for (const agent of agents.splice(0)) agent.onModuleDestroy(); });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function assistant(owners: ReturnType<typeof attendanceOwners>, user: AuthUser, schoolId: string,
    run: <T>(work: () => Promise<T>) => Promise<T>) {
    const sessionHash = randomUUID(), now = new Date(), live = liveSessionExecutionEnvironment(schoolId);
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', user.id).execute();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: user.id, active_school_id: schoolId,
      csrf_token: randomUUID(), created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 300_000), ip_hash: null }).execute();
    const request = (body: unknown = {}, key?: string): AuthenticatedRequest => ({
      authUser: user, body, requestId: randomUUID(), ip: '127.0.0.1', sessionHash, cookies: {},
      headers: key ? { 'idempotency-key': key } : {}, executionEnvironment: live.environment, executionEnvironmentView: live.view,
    }) as AuthenticatedRequest;
    const writes = vi.fn();
    let receiptOverride: ((result: unknown) => unknown) | undefined;
    const dispatch: AgentGateway['dispatch'] = async (capability, input, scope, _credentials, actionId) => run(async () => {
      expect(scope.schoolId).toBe(schoolId);
      expect(scope.userId).toBe(user.id);
      const command = capability.request!(input, scope, actionId);
      const prefix = `/schools/${schoolId}/activities/registers`;
      const [id, operation, subresource] = command.path.slice(prefix.length + 1).split('/');
      if (!command.path.startsWith(prefix)) throw new Error('Only the exact Attendance API is bound in this fixture.');
      const query = Object.fromEntries(Object.entries(command.query ?? {}).filter(([,value]) => value !== undefined)
        .map(([key,value]) => [key,String(value)]));
      const req = request(command.body, actionId);
      const owner = owners.controller;
      if (id === 'for-occurrence' && operation && subresource === 'first-marks') {
        if (command.method === 'GET') return owner.initialMarkPreview(req, schoolId, operation, query);
        if (command.method !== 'POST' || !actionId) throw new Error('First marks require a reviewed command identity.');
        writes(command, actionId);
        const response = await owner.initialMarks(req, schoolId, operation);
        return receiptOverride ? receiptOverride(response) : response;
      }
      if (command.method === 'GET') {
        if (!id) { expect(query.projection_only).toBe('1'); return owner.list(req, schoolId, query); }
        if (operation === 'history') return owner.history(req, schoolId, id, query);
        return owner.detail(req, schoolId, id);
      }
      if (!id || !actionId) throw new Error('Attendance effects require an exact target and reviewed command identity.');
      writes(command, actionId);
      const response = command.method === 'PUT' && operation === 'marks' ? await owner.marks(req, schoolId, id)
        : command.method === 'POST' && operation === 'submit' ? await owner.submit(req, schoolId, id)
          : command.method === 'POST' && operation === 'finalize' ? await owner.finalize(req, schoolId, id)
            : command.method === 'POST' && operation === 'reopen' ? await owner.reopen(req, schoolId, id) : null;
      if (!response) throw new Error('Unsupported Attendance write in the fixture.');
      return receiptOverride ? receiptOverride(response) : response;
    });
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db, new RolesService(db), owners.school, { dispatch } as AgentGateway, memory);
    agents.push(agent);
    const api = new AgentController(agent, memory), { id: thread } = await api.create(request({ portal: 'principal' }));
    const runWith = async (question: string, ...turns: Providers.ModelReply[]) => {
      for (const turn of turns) complete.mockResolvedValueOnce(turn);
      const { run_id: runId } = await api.send(request({ question, client_id: randomUUID() }), thread);
      return () => api.detail(request(), thread).then(result => result.runs.find(item => item.id === runId)!);
    };
    const verifyReview = (question: string, date: string, id: string, tool: string, input = {}, search?: string) =>
      runWith(question, modelCall('find_tools', { query: 'find_attendance_registers' }),
        modelCall('find_attendance_registers', { date, search }),
        modelCall('find_tools', { query: 'participation_register_detail' }),
        modelCall('participation_register_detail', { id }), modelCall('find_tools', { query: tool }),
        modelCall(tool, { record_id: id, ...input }));
    return { runWith, verifyReview, writes, confirm: (id: string) => api.decide(request({ decision: 'confirm' }), thread, id),
      overrideReceipt: (project: typeof receiptOverride) => { receiptOverride = project; } };
  }

  async function scheduledCourse() {
    const f = await createAcademicOfferingFixture(db);
    const owners = attendanceOwners(db, f);
    const date = f.date(2), title = 'Fictional course roll call';
    const run = <T>(work: () => Promise<T>) => f.runAt(`${date}T08:30:00.000Z`, work);
    const [occurrence] = await f.run(async () => {
      const draft = await f.planning.create(academicRequest(f.owner), f.schoolId, {
        idempotency_key: randomUUID(), title, purpose: 'teaching', timezone: 'UTC', starts_on: date, ends_on: date,
        recurrence: 'once', starts_at: '08:00', ends_at: '09:00', offering_id: f.source.id,
        lead_person_id: f.instructor.id, recorder_person_id: f.coordinator_person_id,
        reviewer_person_id: f.coordinator_person_id, attendance_mode: 'roll_call',
      });
      await f.planning.publish(academicRequest(f.owner), f.schoolId, draft.id, { idempotency_key: randomUUID(), expected_revision: draft.revision });
      return f.planning.ensureOccurrences(f.schoolId, date, date);
    });
    return { ...f, ...owners, date, title, occurrenceId: occurrence!.id, run };
  }

  async function course() {
    const f = await scheduledCourse();
    const id = await f.run(() => f.attendance.ensureRegister(f.schoolId, f.occurrenceId));
    return { ...f, id, chat: await assistant(f, f.owner, f.schoolId, f.run) };
  }

  function occurrenceRegisters(schoolId: string, occurrenceId: string) {
    return sql<{ id: string; revision: number }>`SELECT id,revision FROM activity_attendance_registers
      WHERE school_id=${schoolId}::uuid AND occurrence_id=${occurrenceId}::uuid`.execute(db).then(result => result.rows);
  }

  function prepareFirstMark(f: Awaited<ReturnType<typeof scheduledCourse>>, chat: Awaited<ReturnType<typeof assistant>>) {
    return chat.runWith('I observed Sana present. Save this first roll-call mark.',
      modelCall('find_tools', { query: 'find_attendance_registers' }),
      modelCall('find_attendance_registers', { date: f.date, search: f.title }),
      modelCall('find_tools', { query: 'read_initial_activity_roster' }),
      modelCall('read_initial_activity_roster', { id: f.occurrenceId, search: 'Sana' }),
      modelCall('find_tools', { query: 'record_initial_activity_marks' }),
      modelCall('record_initial_activity_marks', { occurrence_id: f.occurrenceId,
        records: [{ person_id: f.learner.id, status: 'present', remarks: 'I saw Sana at roll call.' }] }));
  }

  it('saves the exact first mark and opens one draft only after review, then replays the native receipt once', async () => {
    const f = await scheduledCourse(), chat = await assistant(f, f.owner, f.schoolId, f.run);
    const registers = () => occurrenceRegisters(f.schoolId, f.occurrenceId);
    expect(await registers()).toEqual([]);
    const unauthorized = academicRequest(f.instructor.actor);
    await expect(f.run(() => f.controller.initialMarkPreview(unauthorized, f.schoolId, f.occurrenceId, {})))
      .rejects.toThrow('not part of your current appointment');
    const preview = await f.run(() => f.controller.initialMarkPreview(academicRequest(f.owner), f.schoolId, f.occurrenceId, { search: 'Sana' }));
    expect(preview).toMatchObject({ existing_register_id: null, participants: 2, matches: 1,
      people: [{ id: f.learner.id, name: expect.stringContaining('Sana') }] });
    const read = await prepareFirstMark(f, chat);
    const action = await vi.waitFor(async () => { const result = await read(); expect(result.action?.status, result.answer).toBe('pending'); return result.action!; }, { timeout: 5000 });
    expect(action).toMatchObject({ input: { id: f.occurrenceId, body: { activity: f.title,
      records: [{ name: expect.stringContaining('Sana'), status: 'present' }] } } });
    expect(await registers()).toEqual([]);
    expect(chat.writes).not.toHaveBeenCalled();
    const accepted = await chat.confirm(action.id);
    expect(accepted).toMatchObject({ status: 'succeeded', receipt: { result: {
      occurrence_id: f.occurrenceId, revision: 1, recorded: 1, unrecorded: 1, state: 'draft',
    } } });
    expect(await chat.confirm(action.id)).toEqual(accepted);
    expect(chat.writes).toHaveBeenCalledTimes(1);
    const command = chat.writes.mock.calls[0]![0].body;
    const nativeRequest = (body: unknown, key = action.id) => ({
      ...academicRequest(f.owner), body, headers: { 'idempotency-key': key },
    });
    const replay = await f.run(() => f.controller.initialMarks(nativeRequest(command), f.schoolId, f.occurrenceId));
    expect(replay).toMatchObject({ register: { revision: 1, state: 'draft' }, counts: { recorded: 1, unrecorded: 1 },
      roster: expect.arrayContaining([expect.objectContaining({ person_id: f.secondLearner.id, status: null })]) });
    await expect(f.run(() => f.controller.initialMarks(nativeRequest({ ...command, records: [
      { person_id: f.learner.id, status: 'absent' },
    ] }), f.schoolId, f.occurrenceId))).rejects.toThrow('different attendance action');
    await expect(f.run(() => f.controller.initialMarks(nativeRequest(command, randomUUID()), f.schoolId, f.occurrenceId)))
      .rejects.toThrow('already open');
    await sql`UPDATE schedule_activity_occurrences SET state='cancelled',revision=revision+1
      WHERE school_id=${f.schoolId}::uuid AND id=${f.occurrenceId}::uuid`.execute(db);
    expect(await f.run(() => f.controller.initialMarks(nativeRequest(command), f.schoolId, f.occurrenceId))).toEqual(replay);
    await expect(f.run(() => f.controller.initialMarks(nativeRequest(command, randomUUID()), f.schoolId, f.occurrenceId)))
      .rejects.toThrow('activity was cancelled');
    await expect(f.run(() => f.controller.initialMarks({
      ...nativeRequest(command), authUser: f.instructor.actor,
    }, f.schoolId, f.occurrenceId))).rejects.toThrow('activity was cancelled');
    const retained = await registers();
    expect(retained).toEqual([{ id: expect.any(String), revision: 1 }]);
    const revisions = await sql<{ person_id: string; status: string }>`SELECT person_id,new_status AS status
      FROM activity_attendance_entry_revisions WHERE register_id=${retained[0]!.id}::uuid`.execute(db);
    expect(revisions.rows).toEqual([{ person_id: f.learner.id, status: 'present' }]);
  });

  it('rejects a manual opening during review without writing marks, and rejects a stale owning request', async () => {
    const f = await scheduledCourse(), chat = await assistant(f, f.owner, f.schoolId, f.run);
    const read = await prepareFirstMark(f, chat);
    const action = await vi.waitFor(async () => { const result = await read(); expect(result.action?.status, result.answer).toBe('pending'); return result.action!; }, { timeout: 5000 });
    const opened = await f.run(() => f.workspace.openOccurrence(f.owner, f.schoolId, f.occurrenceId));
    expect(opened.counts.recorded).toBe(0);
    expect(await chat.confirm(action.id)).toMatchObject({ status: 'stale' });
    expect(chat.writes).not.toHaveBeenCalled();
    expect(await occurrenceRegisters(f.schoolId, f.occurrenceId)).toEqual([{ id: opened.register.id, revision: 0 }]);
    const preview = await f.run(() => f.controller.initialMarkPreview(academicRequest(f.owner), f.schoolId, f.occurrenceId, {}));
    const request = { ...academicRequest(f.owner), headers: { 'idempotency-key': randomUUID() }, body: {
      source_fingerprint: preview.source_fingerprint, records: [{ person_id: f.learner.id, status: 'late' }],
    } };
    await expect(f.run(() => f.controller.initialMarks(request, f.schoolId, f.occurrenceId))).rejects.toThrow('already open');
    expect((await f.run(() => f.attendance.detail(f.owner, f.schoolId, opened.register.id))).counts.recorded).toBe(0);
  });

  it('serializes competing first recordings so only the winning review can write', async () => {
    const f = await scheduledCourse(), recorder = academicRequest(f.owner);
    const preview = await f.run(() => f.controller.initialMarkPreview(recorder, f.schoolId, f.occurrenceId, {}));
    const dispatch = (status: 'present' | 'late') => f.run(() => f.controller.initialMarks({
      ...recorder, headers: { 'idempotency-key': randomUUID() }, body: {
        source_fingerprint: preview.source_fingerprint, records: [{ person_id: f.learner.id, status }],
      },
    }, f.schoolId, f.occurrenceId));
    const results = await Promise.allSettled([dispatch('present'), dispatch('late')]);
    const accepted = results.filter(result => result.status === 'fulfilled');
    expect(accepted).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({
      message: expect.stringContaining('already open'),
    }) });
    const retained = await occurrenceRegisters(f.schoolId, f.occurrenceId);
    expect(retained).toEqual([{ id: expect.any(String), revision: 1 }]);
    const state = await f.run(() => f.attendance.detail(f.owner, f.schoolId, retained[0]!.id));
    expect(state).toMatchObject({ register: { revision: 1 }, counts: { recorded: 1, unrecorded: 1 } });
  });

  it('refuses marks for unlisted people, changed sources and cancelled activity without creating a register', async () => {
    const f = await scheduledCourse(), manager = academicRequest(f.owner);
    const source = await f.run(() => f.controller.initialMarkPreview(manager, f.schoolId, f.occurrenceId, {}));
    const dispatch = (personId: string, request = manager) => f.run(() => f.controller.initialMarks({
      ...request, headers: { 'idempotency-key': randomUUID() }, body: {
        source_fingerprint: source.source_fingerprint, records: [{ person_id: personId, status: 'present' }],
      },
    }, f.schoolId, f.occurrenceId));
    await expect(dispatch(f.learner.id, academicRequest(f.instructor.actor))).rejects.toThrow('not part of your current appointment');
    await expect(dispatch(randomUUID())).rejects.toThrow('outside this activity');
    await sql`UPDATE schedule_activity_occurrences SET revision=revision+1
      WHERE school_id=${f.schoolId}::uuid AND id=${f.occurrenceId}::uuid`.execute(db);
    await expect(dispatch(f.learner.id)).rejects.toThrow('reviewed activity, roster or recording source changed');
    await sql`UPDATE schedule_activity_occurrences SET state='cancelled'
      WHERE school_id=${f.schoolId}::uuid AND id=${f.occurrenceId}::uuid`.execute(db);
    await expect(dispatch(f.learner.id)).rejects.toThrow('activity was cancelled');
    expect(await occurrenceRegisters(f.schoolId, f.occurrenceId)).toEqual([]);
  });

  it('previews an exact course roster, submits observed marks, then finalizes and reopens through distinct reviews', async () => {
    const f = await course();
    const marks = [{ person_id: f.learner.id, status: 'present', remarks: 'Checked in at roll call.' },
      { person_id: f.secondLearner.id, status: 'absent' }];
    const review = await f.chat.verifyReview('The fictional course roll call showed Sana present and Asha absent. Submit the register.',
      f.date, f.id, 'submit_participation_register', { records: marks }, f.title);
    const action = await vi.waitFor(async () => {
      const result = await review();
      expect(result.action?.status, result.answer).toBe('pending');
      return result.action!;
    }, { timeout: 5000 });
    expect(action).toMatchObject({ contract: { control: 'approval' }, input: { body: {
      register: f.title, previous_state: 'draft', expected_revision: 0, records: [
        { ...marks[0], previous_status: null }, { ...marks[1], previous_status: null },
      ],
    } } });
    expect(await f.run(() => f.attendance.detail(f.owner, f.schoolId, f.id))).toMatchObject({ register: { revision: 0 }, counts: { recorded: 0 } });
    expect(f.chat.writes).not.toHaveBeenCalled();
    const accepted = await f.chat.confirm(action.id);
    expect(accepted).toMatchObject({ status: 'succeeded', receipt: { result: { id: f.id, state: 'submitted', revision: 1, recorded: 2 } } });
    expect(JSON.stringify(accepted)).not.toContain('Checked in at roll call.');
    expect(await f.chat.confirm(action.id)).toEqual(accepted);
    expect(f.chat.writes).toHaveBeenCalledTimes(1);
    expect(await f.run(() => f.attendance.detail(f.owner, f.schoolId, f.id))).toMatchObject({ roster: expect.arrayContaining([
      expect.objectContaining(marks[0]!), expect.objectContaining(marks[1]!),
    ]) });
    const finalize = await f.chat.verifyReview('Finalize the submitted fictional course register.', f.date, f.id,
      'finalize_participation_register', {}, f.title);
    const finalAction = await vi.waitFor(async () => { const result = await finalize(); expect(result.action?.status, result.answer).toBe('pending'); return result.action!; }, { timeout: 5000 });
    expect(await f.chat.confirm(finalAction.id)).toMatchObject({ status: 'succeeded', receipt: { result: { state: 'locked', revision: 2 } } });
    const reason = 'A signed attendance correction was requested.';
    const reopen = await f.chat.verifyReview(`Reopen the fictional course register. ${reason}`, f.date, f.id,
      'reopen_participation_register', { reason }, f.title);
    const reopenAction = await vi.waitFor(async () => { const result = await reopen(); expect(result.action?.status, result.answer).toBe('pending'); return result.action!; }, { timeout: 5000 });
    expect(await f.chat.confirm(reopenAction.id)).toMatchObject({ status: 'succeeded', receipt: { result: { state: 'submitted', revision: 3 } } });
    expect(f.chat.writes).toHaveBeenCalledTimes(3);
  });

  it('keeps stage/confirmation tied to the current exact owner and never replays a dispatched outcome with a bad response', async () => {
    const f = await course();
    const change = { records: [{ person_id: f.learner.id, status: 'present' }] };
    const prepare = async () => {
      const read = await f.chat.verifyReview('I observed Sana present. Save this one mark for the fictional course.', f.date, f.id,
        'save_participation_marks', change, f.title);
      return vi.waitFor(async () => { const result = await read(); expect(result.action?.status, result.answer).toBe('pending'); return result.action!; }, { timeout: 5000 });
    };
    const old = await prepare();
    await f.run(() => f.attendance.marks(f.owner,f.schoolId,f.id, { expected_revision:0,
      records:[{ person_id:f.secondLearner.id, status:'late', remarks:'Separate manual remark' }] }, academicRequest(f.owner)));
    expect(await f.chat.confirm(old.id)).toMatchObject({ status: 'stale' });
    expect(f.chat.writes).not.toHaveBeenCalled();
    const current = await prepare();
    f.chat.overrideReceipt(() => ({ register: { id: randomUUID(), revision: 2 } }));
    expect(await f.chat.confirm(current.id)).toMatchObject({ status: 'uncertain' });
    expect(await f.chat.confirm(current.id)).toMatchObject({ status: 'uncertain' });
    expect(f.chat.writes).toHaveBeenCalledTimes(1);
    const state = await f.run(() => f.attendance.detail(f.owner, f.schoolId, f.id));
    expect(state).toMatchObject({ register: { revision: 2, state: 'draft' }, roster: expect.arrayContaining([
      expect.objectContaining({ person_id: f.learner.id, status: 'present' }),
      expect.objectContaining({ person_id: f.secondLearner.id, status: 'late', remarks: 'Separate manual remark' }),
    ]) });
    await expect(f.run(() => f.attendance.detail({ ...f.owner, active_school_id: randomUUID() }, f.schoolId, f.id)))
      .rejects.toThrow('Choose this institution');
    const history = attendanceParityCapabilities.find(capability => capability.name === 'participation_register_history')!;
    const raw = await f.run(() => f.attendance.history(f.owner, f.schoolId, f.id, { page_size: 20 }));
    expect(history.sourceProjection!(raw, { id: f.id }, {} as never)).toMatchObject({ history: expect.arrayContaining([
      expect.objectContaining({ person_id: f.learner.id, status: 'present', register_revision: 2 }),
    ]) });
  });

  it('looks up a retained school daily register without creating or migrating one during discovery', async () => {
    const f = await createTeachingSessionFixture(db);
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const at = `${date}T16:30:00.000Z`;
    const env = createLiveExecutionEnvironment({ institution_id: f.schoolId, clock: { now: () => new Date(at), nowIso: () => at } });
    const run = <T>(work: () => Promise<T>) => executionEnvironmentStorage.run(env, work);
    const owners = attendanceOwners(db, f);
    await run(() => new ProgressiveSetupService(db, f.core, f.core, f.core).setupAttendance(f.owner, f.schoolId, {
      group_name: 'Example Class', participant_names: ['Kim Example', 'Sam Example'],
      responsible: { kind: 'current_user', self_teaches: true, display_name: 'Fictional school teacher' },
      session: { starts_at: '09:00', ends_at: '10:00', weekdays: [1, 2, 3, 4, 5, 6, 7] },
    }, academicRequest(f.owner)));
    const counts = () => sql<{ count: number }>`SELECT count(*)::int AS count FROM activity_attendance_registers
      WHERE school_id=${f.schoolId}::uuid`.execute(db).then(result => result.rows[0]!.count);
    const read = (projectionOnly: boolean) => run(() => owners.workspace.list(f.owner,f.schoolId,{ date, ...(projectionOnly ? { projection_only: '1' } : {}) }));
    const before = await counts();
    expect((await read(true)).registers).toEqual(expect.arrayContaining([expect.objectContaining({ source_kind: 'daily_class', entry_mode: 'legacy' })]));
    expect(await counts()).toBe(before);
    const retained = (await read(false)).registers.find(item => item.source_kind === 'daily_class' && item.entry_mode === 'participation')!;
    expect(retained).toBeDefined();
    const after = await counts();
    expect((await read(true)).registers).toEqual(expect.arrayContaining([expect.objectContaining({ id: retained.id, entry_mode: 'participation' })]));
    expect(await counts()).toBe(after);
    const daily = await run(() => owners.attendance.detail(f.owner, f.schoolId, retained.id));
    const kim = daily.roster.find(person => person.name === 'Kim Example')!;
    expect(kim.status).toBeNull();
    const chat = await assistant(owners, f.owner, f.schoolId, run);
    const getReview = await chat.verifyReview('I observed Kim Example present in Example Class. Save that attendance mark.', date, retained.id,
      'save_participation_marks', { records: [{ person_id: kim.person_id, status: 'present' }] }, 'Example Class');
    const action = await vi.waitFor(async () => {
      const result = await getReview();
      expect(result.action?.status, result.answer).toBe('pending');
      return result.action!;
    }, { timeout: 5000 });
    expect(chat.writes).not.toHaveBeenCalled();
    expect(await chat.confirm(action.id)).toMatchObject({ status: 'succeeded', receipt: { result: {
      id: retained.id, state: 'draft', revision: daily.register.revision + 1, recorded: 1,
    } } });
    expect((await run(() => owners.attendance.detail(f.owner, f.schoolId, retained.id))).roster).toEqual(expect.arrayContaining([
      expect.objectContaining({ person_id: kim.person_id, status: 'present' }),
      expect.objectContaining({ name: 'Sam Example', status: null }),
    ]));
    const staff = await createClassPracticeFixture(db);
    await expect(run(() => owners.workspace.list(staff.owner, f.schoolId, { date, projection_only:'1' }))).rejects.toThrow('Choose this institution');
  });
});
