import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { stableHash, type AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { simulationSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { CampusDatesController } from '../src/campus-dates/campus-dates.controller.js';
import { ApiExceptionFilter } from '../src/common/errors.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createCampusDatesFixture } from './campus-dates.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'structured-input-fixture', complete }),
  modelAvailability: () => Promise.resolve({ provider: 'ollama', model: 'structured-input-fixture', ready: true, local: true }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const inputTool = 'request_assistant_input', publish = 'publish_campus_date', observe = 'published_campus_dates';
const title = 'Fictional programme welcome', date = '2027-05-06', note = 'An informational campus date.';
const requestForm = (capability: string, known_arguments: Record<string, string> = {}): Providers.ModelReply => ({
  text: '', calls: [{ id: 'input', name: inputTool, arguments: { capability, known_arguments } }],
});
const description = { description: note };
const inputSummaryPrefix = '\nConversation input: ';
function inputSummary(tools: Parameters<Providers.AgentModel['complete']>[1], capability: string): unknown {
  const summary = tools.find(tool => tool.name === capability)?.description.split(inputSummaryPrefix)[1];
  return summary ? JSON.parse(summary) : undefined;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

@Module({})
class StructuredInputHttpFixture {}

describe.skipIf(!isolated)('authenticated A2UI input checkpoints through the existing Assistant API', () => {
  let db: DatabaseService;
  let app: NestFastifyApplication | undefined;
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'structured-input-fixture');
  });
  beforeEach(() => complete.mockReset());
  afterEach(async () => { await app?.close(); app = undefined; });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function fixture() {
    const dates = await createCampusDatesFixture(db);
    const sessionHash = randomUUID(), now = new Date(), otherSessionHash = randomUUID();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', dates.owner.id).execute();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: dates.owner.id, csrf_token: randomUUID(),
      active_school_id: dates.schoolId, created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 300_000), ip_hash: null }).execute();
    await db.insertInto('auth_sessions').values({ token_hash:otherSessionHash,user_id:dates.owner.id,csrf_token:randomUUID(),
      active_school_id:dates.schoolId,created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+300_000),ip_hash:null }).execute();
    const domain = new CampusDatesController(dates.service);
    const dispatch = vi.fn<AgentGateway['dispatch']>(async (capability, input, scope, _credentials, actionId) => {
      const command = capability.request?.(input, scope, actionId);
      const root = `/schools/${dates.schoolId}/campus-dates`;
      const req = { authUser: dates.owner } as AuthenticatedRequest;
      if (command?.method === 'GET' && command.path === root) {
        const query = Object.fromEntries(Object.entries(command.query ?? {}).map(([key, value]) => [key, String(value)]));
        return dates.run(() => domain.list(req, dates.schoolId, query));
      }
      if (command?.method === 'POST' && command.path === root && actionId && capability.name === publish) {
        return dates.run(() => domain.publish(req, dates.schoolId, command.body));
      }
      throw new Error(`Unexpected owning operation: ${capability.name}`);
    });
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as unknown as AgentGateway, memory);
    Reflect.defineMetadata('design:paramtypes', [AgentService, AgentMemoryService], AgentController);
    app = await NestFactory.create<NestFastifyApplication>({ module: StructuredInputHttpFixture, controllers: [AgentController],
      providers: [{ provide: AgentService, useValue: agent }, { provide: AgentMemoryService, useValue: memory }] }, new FastifyAdapter(), { logger: false });
    app.useGlobalFilters(new ApiExceptionFilter());
    const server = app.getHttpAdapter().getInstance();
    const scenarioId = randomUUID(), scenarioRunId = randomUUID();
    const simulation = simulationSessionExecutionEnvironment({ institution_id: dates.schoolId, scenario_id: scenarioId, run_id: scenarioRunId,
      namespace_id: `scenario:${scenarioId}:run:${scenarioRunId}`, virtual_now: now.toISOString(), time_zone: 'Asia/Kolkata',
      source_snapshot_at: now.toISOString(), source_snapshot_ref: 'scratch-fixture', expires_at: new Date(now.getTime() + 300_000).toISOString() },
    { manifest_ref: 'scratch-fixture', checked_at: now.toISOString() });
    server.addHook('onRequest', (raw, _reply, done) => {
      const req = raw as AuthenticatedRequest;
      req.authUser = raw.headers['x-fixture-actor'] === 'other' ? dates.member : dates.owner;
      req.requestId = randomUUID();
      req.cookies = {};
      req.sessionHash = raw.headers['x-fixture-session']==='other' ? otherSessionHash : sessionHash;
      if (raw.headers['x-fixture-world'] === 'simulation') {
        req.executionEnvironment = simulation.environment;
        req.executionEnvironmentView = simulation.view;
      }
      done();
    });
    await app.init(); await server.ready();

    const root = '/api/v1/agent';
    const headers = (input = true): Record<string, string> => input ? { 'x-thatcampus-assistant-input':'2' } : {};
    const create = async (): Promise<string> => {
      const result = await server.inject({ method: 'POST', url: `${root}/threads`, payload: { portal: 'principal' } });
      expect(result.statusCode).toBe(201);
      return result.json().id;
    };
    const thread = await create(), path = `${root}/threads/${thread}`;
    const send = async (question: string, supportsInput = true) =>
      server.inject({ method: 'POST', url: `${path}/messages`, headers: headers(supportsInput), payload: { question, client_id: randomUUID() } });
    const detail = async (runId: string, options = headers()) => {
      const response = await server.inject({ method: 'GET', url: path, headers: options });
      expect(response.statusCode).toBe(200);
      return response.json().runs.find((run: { id: string }) => run.id === runId);
    };
    const actionRows = async () => (await sql<{ id: string; status: string }>`SELECT action.id,action.status FROM agent_actions action
      JOIN agent_runs run ON run.id=action.run_id WHERE run.thread_id=${thread}::uuid`.execute(db)).rows;
    const domainRows = () => db.selectFrom('campus_dates').select(['id', 'title', 'starts_on']).where('school_id', '=', dates.schoolId).execute();
    const waitForm = async (response: Awaited<ReturnType<typeof send>>, capability: string, purpose: 'read_parameters' | 'task_details') => {
      expect(response.statusCode).toBe(202);
      const runId: string = response.json().run_id;
      const checkpoint = await vi.waitFor(async () => {
        const run = await detail(runId);
        expect(run.action).toBeNull();
        expect(run.input_request).toMatchObject({ version: '2', thread_id: thread, run_id: runId,
          definition: { capability }, purpose });
        return run.input_request as { input_id: string; fields: Array<{ id: string; kind: string; required: boolean }> };
      }, { timeout: 5_000 });
      return { runId, checkpoint };
    };
    const submit = (runId: string, inputId: string, values: Record<string, string>, options: {
      requestId?: string; targetThread?: string; headers?: Record<string, string>;
    } = {}) => server.inject({ method: 'POST', url: `${root}/threads/${options.targetThread ?? thread}/runs/${runId}/input`,
      headers: options.headers ?? headers(), payload: { version: '2', input_id: inputId, request_id: options.requestId ?? randomUUID(), values } });
    const dismiss = (runId: string, inputId: string) => server.inject({ method: 'DELETE', url: `${path}/runs/${runId}/input/${inputId}`, headers: headers() });
    const stop = (runId: string) => server.inject({ method: 'POST', url: `${path}/runs/${runId}/cancel`, headers: headers(), payload: {} });
    return { dates, server, thread, path, root, headers, create, send, detail, waitForm, submit, dismiss, stop, actionRows, domainRows, dispatch };
  }

  it('admits one exact Chat continuation for parallel retries, then requires the ordinary human approval', async () => {
    const f = await fixture();
    complete.mockResolvedValueOnce(requestForm(publish, description));
    const { runId, checkpoint } = await f.waitForm(await f.send(`Prepare a campus date with the description “${note}”`), publish, 'task_details');
    expect(complete).toHaveBeenCalledTimes(1);
    const [, tools] = complete.mock.calls[0]!;
    expect(tools).toContainEqual(expect.objectContaining({ name: inputTool }));
    expect(inputSummary(tools, publish)).toMatchObject({ purpose: 'task_details', fields: expect.arrayContaining([
      { id: 'title', required: true }, { id: 'starts_on', required: true }, { id: 'description', required: false },
    ]) });
    expect(checkpoint.fields.filter(field => field.required).map(({ id, kind, required }) => ({ id, kind, required }))).toEqual([
      { id: 'title', kind: 'text', required: true }, { id: 'starts_on', kind: 'date', required: true },
    ]);
    expect(checkpoint.fields.some(field => field.id === 'description')).toBe(false);
    expect((await f.detail(runId, f.headers(false))).input_request == null).toBe(true);
    expect((await f.detail(runId, { 'x-thatcampus-assistant-input': '1' })).input_request == null).toBe(true);
    expect((await f.server.inject({ method: 'GET', url: `${f.path}/runs/${runId}/lifecycle` })).json()).toMatchObject({ phase: 'settled' });
    expect((await f.server.inject({ method: 'GET', url: `${f.path}/runs/${runId}/events` })).json().events.some((event: { type: string }) => event.type === 'TOOL_CALL_START')).toBe(false);
    expect(await f.actionRows()).toHaveLength(0);
    const requestId = randomUUID(), input = { title, starts_on: date };
    const bad = await f.submit(runId, checkpoint.input_id, { ...input, approve: 'true' });
    expect(bad.statusCode).toBe(400);
    expect((await f.submit(runId, checkpoint.input_id, { ...input, starts_on: '2027-02-29' })).statusCode).toBe(400);
    const [initial, replay] = await Promise.all([
      f.submit(runId, checkpoint.input_id, input, { requestId }), f.submit(runId, checkpoint.input_id, input, { requestId }),
    ]);
    expect([initial.statusCode, replay.statusCode]).toEqual([202, 202]);
    const continued: string = initial.json().run_id;
    expect(continued).not.toBe(runId);
    expect(replay.json()).toEqual({ run_id: continued });
    const persisted = await sql<{ kind: string; input: unknown; snapshot_hash: string }>`SELECT kind,input,snapshot_hash FROM agent_tool_steps
      WHERE run_id=${continued}::uuid AND capability='assistant_input_continuation'`.execute(db);
    const exact = { source_run_id: runId, capability: publish, arguments: { ...input, description: note } };
    expect(persisted.rows).toEqual([{ kind: 'handoff', input: exact, snapshot_hash: stableHash(exact) }]);
    expect((await f.submit(runId, checkpoint.input_id, { ...input, title: 'Another title' }, { requestId })).statusCode).toBe(409);
    const action = await vi.waitFor(async () => {
      const turn = await f.detail(continued);
      expect(turn?.action).toMatchObject({ status: 'pending', capability: publish, input: { body: { ...input, description: note, ends_on: date } } });
      return turn.action;
    }, { timeout: 5_000 });
    expect(await f.actionRows()).toEqual([{ id: action.id, status: 'pending' }]);
    expect((await f.detail(runId)).input_request == null).toBe(true);
    expect(await f.domainRows()).toHaveLength(0);
    expect(complete).toHaveBeenCalledTimes(1);
    expect((await f.send('Apply the reviewed date')).statusCode).toBe(409);

    const review = await f.server.inject({ method: 'POST', url: `${f.path}/actions/${action.id}`, headers: f.headers(), payload: { decision: 'confirm' } });
    expect(review.statusCode).toBe(200);
    expect(review.json()).toMatchObject({ status: 'succeeded' });
    expect(await f.domainRows()).toEqual([{ id: expect.any(String), title, starts_on: date }]);
    expect(f.dispatch.mock.calls.filter(([, , , , effect]) => effect)).toHaveLength(1);
  });

  it('fences wrong thread, actor, deployment and sign-in, and dismisses the current checkpoint without an effect', async () => {
    const f = await fixture();
    complete.mockResolvedValueOnce(requestForm(publish));
    const original = await f.waitForm(await f.send('I need a new important campus date.'), publish, 'task_details');
    const { runId, checkpoint: { input_id: inputId } } = original;
    const input = { title, starts_on: date };
    expect((await f.submit(runId, inputId, input, { headers: { ...f.headers(), 'x-fixture-actor': 'other' } })).statusCode).toBe(404);
    const wrongThread=await f.create();
    expect((await f.submit(runId,inputId,input,{targetThread:wrongThread})).statusCode).toBe(404);
    expect((await f.submit(runId,inputId,input,{headers:{...f.headers(),host:'different-fixture.test'}})).statusCode).toBe(409);
    expect((await f.submit(runId,inputId,input,{headers:{...f.headers(),'x-fixture-session':'other'}})).statusCode).toBe(409);
    expect((await f.detail(runId,{...f.headers(),'x-fixture-session':'other'})).input_request).toBeUndefined();
    const current=original;
    const dismissed = await f.dismiss(current.runId, current.checkpoint.input_id);
    expect(dismissed.statusCode).toBe(200);
    expect(dismissed.json()).toMatchObject({ dismissed: true });
    expect((await f.detail(current.runId)).input_request == null).toBe(true);
    expect([409, 410]).toContain((await f.submit(current.runId, current.checkpoint.input_id, input)).statusCode);
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toHaveLength(0);
  });

  it('keeps Live forms out of a selected Simulation and leaves their Live state unchanged', async () => {
    const f = await fixture();
    complete.mockResolvedValueOnce(requestForm(publish));
    const { runId, checkpoint } = await f.waitForm(await f.send('Prepare a campus date.'), publish, 'task_details');
    const headers = { ...f.headers(), 'x-fixture-world': 'simulation' };
    const status = await f.server.inject({ method: 'GET', url: `${f.root}/status?portal=principal`, headers });
    expect(status.statusCode).toBe(200);
    expect(status.json().input_request_protocol).toBeUndefined();
    const detail = await f.server.inject({ method: 'GET', url: f.path, headers });
    expect(detail.statusCode).toBe(403);
    expect(detail.json().runs).toBeUndefined();
    const submission = await f.submit(runId, checkpoint.input_id, { title, starts_on: date }, { headers });
    const dismissal = await f.server.inject({ method: 'DELETE', url: `${f.path}/runs/${runId}/input/${checkpoint.input_id}`, headers });
    for (const response of [submission, dismissal]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { detail: 'This Assistant client has not enabled conversation forms.' } });
    }
    expect((await f.detail(runId)).input_request).toMatchObject({ input_id: checkpoint.input_id });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toHaveLength(0);
  });

  it('expires or supersedes waiting input without replaying an old task', async () => {
    const f = await fixture();
    complete.mockResolvedValueOnce(requestForm(publish));
    const expired = await f.waitForm(await f.send('Prepare an informational date.'), publish, 'task_details');
    await sql`UPDATE agent_input_requests SET created_at=clock_timestamp()-interval '16 minutes', expires_at=clock_timestamp()-interval '1 minute'
      WHERE id=${expired.checkpoint.input_id}::uuid`.execute(db);
    expect((await f.detail(expired.runId)).input_request == null).toBe(true);
    const values = { title, starts_on: date };
    expect([409, 410]).toContain((await f.submit(expired.runId, expired.checkpoint.input_id, values)).statusCode);

    complete.mockResolvedValueOnce(requestForm(publish));
    const superseded = await f.waitForm(await f.send('Start a different date.'), publish, 'task_details');
    complete.mockResolvedValueOnce({ text: 'I can explain what dates the Calendar shows.', calls: [] });
    const latest = await f.send('Leave the form and explain what the Calendar shows instead.');
    expect(latest.statusCode).toBe(202);
    await vi.waitFor(async () => expect(await f.detail(latest.json().run_id)).toMatchObject({ status: 'completed', action: null }));
    expect((await f.detail(superseded.runId)).input_request == null).toBe(true);
    expect([409, 410]).toContain((await f.submit(superseded.runId, superseded.checkpoint.input_id, values)).statusCode);
    const checkpoints = await sql<{ continuation_run_id: string | null }>`SELECT continuation_run_id FROM agent_input_requests
      WHERE id IN (${expired.checkpoint.input_id}::uuid, ${superseded.checkpoint.input_id}::uuid)`.execute(db);
    expect(checkpoints.rows).toEqual([{ continuation_run_id: null }, { continuation_run_id: null }]);
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toHaveLength(0);
  });

  it.each(['stop', 'submit'] as const)('serializes a queued %s before its competing form lifecycle request', async winner => {
    const f = await fixture();
    complete.mockResolvedValueOnce(requestForm(publish));
    const { runId, checkpoint } = await f.waitForm(await f.send('Prepare a new campus date.'), publish, 'task_details');
    // Keep the fixture's lock holder and observer outside the two-connection HTTP pool.
    const coordination = new DatabaseService();
    const requestId = randomUUID();
    const submit = () => f.submit(runId, checkpoint.input_id, { title, starts_on: date }, { requestId });
    const stop = () => f.stop(runId);
    const queued: Array<ReturnType<typeof submit>> = [];
    try {
      await coordination.transaction().execute(async tx => {
        const { rows: [blocker] } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid
          FROM agent_runs WHERE id=${runId}::uuid FOR UPDATE`.execute(tx);
        const queueSize = (expected: number) => vi.waitFor(async () => {
          const locks = await sql<{ count: number }>`WITH RECURSIVE waiting(pid) AS (
            SELECT ${blocker!.pid}::int
            UNION
            SELECT activity.pid FROM pg_stat_activity activity
            JOIN waiting holder ON holder.pid = ANY(pg_blocking_pids(activity.pid))
            WHERE activity.datname = current_database() AND activity.wait_event_type = 'Lock'
          ) SELECT count(*)::int - 1 AS count FROM waiting`.execute(coordination);
          expect(locks.rows[0]?.count).toBe(expected);
        }, { timeout: 5_000 });
        queued.push(winner === 'stop' ? stop() : submit());
        await queueSize(1);
        queued.push(winner === 'stop' ? submit() : stop());
        await queueSize(2);
      });
      const [first, second] = await Promise.all(queued);
      const stopped = winner === 'stop' ? first! : second!;
      const supplied = winner === 'stop' ? second! : first!;
      expect(stopped.statusCode).toBe(200);
      if (winner === 'stop') {
        expect(stopped.json()).toMatchObject({ cancelled: true, outcome: 'prevented' });
        expect(supplied.statusCode).toBe(409);
        expect((await submit()).statusCode).toBe(409);
        expect(await f.actionRows()).toHaveLength(0);
      } else {
        expect(stopped.json()).toMatchObject({ cancelled: false, outcome: 'settled' });
        expect(supplied.statusCode).toBe(202);
        expect((await submit()).json()).toEqual(supplied.json());
        await vi.waitFor(async () => expect(await f.detail(supplied.json().run_id)).toMatchObject({
          status: 'confirmation', action: { status: 'pending', capability: publish },
        }));
        expect(await f.actionRows()).toHaveLength(1);
      }
      expect((await f.detail(runId)).input_request == null).toBe(true);
      expect(await f.domainRows()).toHaveLength(0);
    } finally {
      await Promise.allSettled(queued);
      await coordination.destroy();
    }
  });

  it('refreshes a formerly verified Calendar source and stops when its record revision changed', async () => {
    const f = await fixture();
    const original = await f.dates.run(() => f.dates.service.publish(f.dates.owner, f.dates.schoolId,
      f.dates.input({ title: 'Earlier information', starts_on: date, ends_on: date })));
    complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'find-calendar', name: 'find_tools', arguments: { query: 'published campus dates month' } }] })
      .mockResolvedValueOnce({ text: '', calls: [{ id: 'read-calendar', name: observe, arguments: { date } }] })
      .mockResolvedValueOnce(requestForm(publish));
    const { runId, checkpoint } = await f.waitForm(await f.send('Check the published May dates and prepare another important date.'), publish, 'task_details');
    const [modelMessages, modelTools] = complete.mock.calls[1]!;
    const discovery = modelMessages.find(message => message.role === 'tool' && message.callId === 'find-calendar');
    expect(discovery).toBeDefined();
    const advertised = inputSummary(modelTools, observe);
    expect(advertised).toEqual({ purpose: 'read_parameters', fields: [{ id: 'date', required: true }] });
    expect(JSON.parse(discovery!.content)).toMatchObject({ tools: expect.arrayContaining([
      expect.objectContaining({ name: observe, conversation_input: advertised }),
    ]) });
    const basis = await sql<{ capability: string; result: unknown }>`SELECT capability,result FROM agent_tool_steps WHERE run_id=${runId}::uuid AND kind='read'`.execute(db);
    expect(basis.rows).toEqual([{ capability: observe, result: expect.objectContaining({ items: [expect.objectContaining({ id: original.id, revision: 1 })] }) }]);
    await f.dates.run(() => f.dates.service.correct(f.dates.owner, f.dates.schoolId, original.id,
      f.dates.input({ title: 'Corrected information', starts_on: date, ends_on: date, expected_revision: 1, reason: 'The original title changed.' })));

    const values = { title, starts_on: date }, requestId = randomUUID();
    const submitted = await f.submit(runId, checkpoint.input_id, values, { requestId });
    expect(submitted.statusCode).toBe(202);
    await vi.waitFor(async () => expect(await f.detail(submitted.json().run_id)).toMatchObject({ status: 'failed',
      action: null, answer: expect.stringMatching(/information used in this form changed/i) }));
    const replayed = await f.submit(runId, checkpoint.input_id, values, { requestId });
    expect(replayed.statusCode).toBe(202);
    expect(replayed.json()).toEqual(submitted.json());
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toEqual([{ id: original.id, title: 'Corrected information', starts_on: date }]);
    expect(complete).toHaveBeenCalledTimes(3);
    expect(f.dispatch.mock.calls.every(([, , , , effect]) => !effect)).toBe(true);
  });

  it('summarizes a complete read form result from the owning Calendar API without exposing effect tools', async () => {
    const f = await fixture();
    await f.dates.run(() => f.dates.service.publish(f.dates.owner, f.dates.schoolId, f.dates.input({ title, starts_on: date, ends_on: date })));
    const before = await f.domainRows();
    const answer = `${title} is scheduled for May 6.`;
    complete.mockResolvedValueOnce(requestForm(observe)).mockResolvedValueOnce({ text: answer, calls: [] });
    const { runId, checkpoint } = await f.waitForm(await f.send('What important dates are published?'), observe, 'read_parameters');
    expect(complete).toHaveBeenCalledTimes(1);
    expect(inputSummary(complete.mock.calls[0]![1], observe)).toEqual({ purpose: 'read_parameters', fields: [{ id: 'date', required: true }] });
    expect(checkpoint.fields).toEqual([expect.objectContaining({ id: 'date', label: 'Choose a day in the month' })]);
    expect((await f.detail(runId)).answer).toBe('Choose the details for this lookup.');
    const result = await f.submit(runId, checkpoint.input_id, { date });
    expect(result.statusCode).toBe(202);
    const continued: string = result.json().run_id;
    await vi.waitFor(async () => expect(await f.detail(continued)).toMatchObject({ status: 'completed', action: null,
      answer,
      evidence: [expect.objectContaining({ capability: observe })] }), { timeout: 5_000 });
    expect(complete).toHaveBeenCalledTimes(2);
    const [messages, tools] = complete.mock.calls[1]!;
    expect(tools).toEqual([]);
    const source = messages.find(message => message.role === 'user');
    expect(JSON.parse(source!.content)).toMatchObject({ data: {
      from: '2027-05-01', until: '2027-05-31', items: [expect.objectContaining({ title, starts_on: date })],
    } });
    const steps = await sql<{ capability: string; input: unknown }>`SELECT capability,input FROM agent_tool_steps WHERE run_id=${continued}::uuid AND kind='read'`.execute(db);
    expect(steps.rows).toEqual([{ capability: observe, input: { date } }]);
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toEqual(before);
    expect(f.dispatch.mock.calls.every(([, , , , effect]) => !effect)).toBe(true);
  });

  it('returns the complete month from the owning Calendar API to the conversation model', async () => {
    const f = await fixture();
    await f.dates.run(() => f.dates.service.publish(f.dates.owner, f.dates.schoolId, f.dates.input({ title, starts_on: date, ends_on: date })));
    const before = await f.domainRows();
    const answer = `May 6: ${title}.`;
    complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'show-month', name: observe,
      arguments: { date } }] })
      .mockResolvedValueOnce({ text: answer, calls: [] });

    const response = await f.send('Show the published campus dates for May 2027.');
    expect(response.statusCode).toBe(202);
    const runId = response.json().run_id;
    await vi.waitFor(async () => expect(await f.detail(runId)).toMatchObject({
      status: 'completed', answer, action: null,
      evidence: [expect.objectContaining({ capability: observe })],
    }));
    expect(complete).toHaveBeenCalledTimes(2);
    const [messages, tools] = complete.mock.calls[1]!;
    expect(tools.find(tool => tool.name === observe)?.parameters.properties).not.toHaveProperty('assistant_response');
    const source = messages.find(message => message.role === 'tool' && message.callId === 'show-month');
    expect(JSON.parse(source!.content)).toMatchObject({ data: {
      total_pages: 1, items: [expect.objectContaining({ title, starts_on: date })],
    } });
    const steps = (await sql<{ capability: string; input: unknown }>`SELECT capability,input FROM agent_tool_steps
      WHERE run_id=${runId}::uuid AND kind='read'`.execute(db)).rows;
    expect(steps).toEqual([{ capability: observe, input: { date } }]);
    expect(await f.domainRows()).toEqual(before);
    expect(await f.actionRows()).toHaveLength(0);
  });

  it('keeps the stopped result when a Calendar read settles after Stop', async () => {
    const f = await fixture();
    const dispatched = deferred(), release = deferred();
    const owningRead = f.dispatch.getMockImplementation()!;
    f.dispatch.mockImplementationOnce(async (...args) => {
      dispatched.resolve();
      await release.promise;
      return owningRead(...args);
    });
    complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'show-month', name: observe,
      arguments: { date } }] });

    const response = await f.send('Show the published campus dates for May 2027.');
    expect(response.statusCode).toBe(202);
    const runId = response.json().run_id;
    try {
      await dispatched.promise;
      expect((await f.stop(runId)).json()).toMatchObject({ cancelled: true });
    } finally { release.resolve(); }
    await vi.waitFor(async () => {
      expect((await sql`SELECT 1 FROM audit_events WHERE target_id=${runId}::uuid AND action='agent.run.failed'
        AND metadata->>'code'='cancelled'`.execute(db)).rows).toHaveLength(1);
    });
    const stored = (await sql<{ answer: string; evidence: unknown[] }>`SELECT answer,evidence FROM agent_runs
      WHERE id=${runId}::uuid`.execute(db)).rows[0]!;
    expect(stored.answer).toMatch(/cancelled/i);
    expect(stored.evidence).toEqual([]);
    expect((await sql`SELECT 1 FROM agent_tool_steps WHERE run_id=${runId}::uuid AND kind='read'`.execute(db)).rows).toHaveLength(0);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(await f.actionRows()).toHaveLength(0);
  });

  it('keeps ordinary Chat and lifecycle available without negotiating forms', async () => {
    const f = await fixture();
    const base = { method: 'GET' as const, url: `${f.root}/status?portal=principal` };
    const legacy = await f.server.inject({ ...base, headers: f.headers(false) });
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json()).toMatchObject({ run_lifecycle_protocol: '1' });
    expect(legacy.json().input_request_protocol).toBeUndefined();
    expect(legacy.json().execution_policy_version).toBeUndefined();
    expect(legacy.json().ui_capability_protocols).toBeUndefined();
    const optIn = await f.server.inject({ ...base, headers: f.headers() });
    expect(optIn.json()).toMatchObject({ input_request_protocol: '2' });
    complete.mockImplementationOnce((_messages, tools) => {
      expect(tools.some(tool => tool.name === inputTool)).toBe(false);
      expect(tools).toContainEqual(expect.objectContaining({ name: publish }));
      expect(tools.some(tool => tool.description.includes(inputSummaryPrefix))).toBe(false);
      return Promise.resolve(requestForm(publish));
    }).mockResolvedValueOnce({ text: 'What title and date should I use?', calls: [] });
    const response = await f.send('Please publish an important date.', false);
    expect(response.statusCode).toBe(202);
    await vi.waitFor(async () => {
      const turn = await f.detail(response.json().run_id);
      expect(turn?.status).toBe('completed');
      expect(turn.input_request == null).toBe(true);
      expect(turn.action).toBeNull();
    }, { timeout: 5_000 });
    expect(await f.actionRows()).toHaveLength(0);
    expect(await f.domainRows()).toHaveLength(0);
  });

  it('rejects retired control transports and closes an old pending review without replaying it', async()=>{
    const f=await fixture();
    const client_id=randomUUID();
    const oldPayload=await f.server.inject({method:'POST',url:`${f.path}/messages`,headers:f.headers(),
      payload:{question:'Run a screen edit',client_id,ui_context:{screen:'workspace'}}});
    expect(oldPayload.statusCode).toBe(400);
    const oldPolicy=await f.server.inject({method:'POST',url:`${f.path}/messages`,
      headers:{...f.headers(),'x-thatcampus-assistant-policy':'{}'},payload:{question:'Run a screen edit',client_id}});
    expect(oldPolicy.statusCode).toBe(400);
    expect((await f.server.inject({method:'GET',url:`${f.path}/ui-capabilities`})).statusCode).toBe(404);
    expect((await f.server.inject({method:'PATCH',url:`${f.path}/execution-policy`,payload:{}})).statusCode).toBe(404);
    complete.mockResolvedValueOnce(requestForm(publish));
    const {runId,checkpoint}=await f.waitForm(await f.send('Prepare a campus date.'),publish,'task_details');
    const answer=await f.submit(runId,checkpoint.input_id,{title,starts_on:date});
    const continuation=answer.json().run_id;
    const action=await vi.waitFor(async()=>{
      const turn=await f.detail(continuation);
      expect(turn.action).toMatchObject({status:'pending'});
      return turn.action;
    });
    await sql`UPDATE agent_run_execution_policies SET snapshot='{"policy":{"mode":"interactive"}}'::jsonb
      WHERE run_id=${continuation}::uuid`.execute(db);
    const response=await f.server.inject({method:'POST',url:`${f.path}/actions/${action.id}`,headers:f.headers(),payload:{decision:'confirm'}});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({status:'stale'});
    const historical=await f.detail(continuation);
    expect(historical).toMatchObject({status:'completed',action:{status:'stale',receipt:expect.objectContaining({message:expect.stringMatching(/update/i)})}});
    const events=await f.server.inject({method:'GET',url:`${f.path}/runs/${continuation}/events`});
    expect(events.json().events.some((event:{type:string})=>event.type.startsWith('TOOL_CALL'))).toBe(false);
    expect(await f.domainRows()).toHaveLength(0);
    expect(f.dispatch.mock.calls.filter(([, , , , effect])=>effect)).toHaveLength(0);
  });


  it('retains a recorded prior result and flags a previously admitted step for verification', async()=>{
    const f=await fixture();
    const applied=randomUUID(), unresolved=randomUUID();
    await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,answer,status,progress,provider,model,finished_at) VALUES
      (${applied}::uuid,${f.thread}::uuid,${randomUUID()}::uuid,'Earlier recorded request','The app recorded the earlier result.',
        'completed','App step recorded','fixture','fixture',clock_timestamp()),
      (${unresolved}::uuid,${f.thread}::uuid,${randomUUID()}::uuid,'Earlier unresolved request','The step is ready.',
        'completed','Ready in the app','fixture','fixture',clock_timestamp())`.execute(db);
    await sql`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result) VALUES
      (${unresolved}::uuid,'assistant_legacy_ui_receipt','handoff','{}','{}')`.execute(db);
    expect(await f.detail(applied)).toMatchObject({status:'completed',progress:'App step recorded',answer:'The app recorded the earlier result.'});
    expect(await f.detail(unresolved)).toMatchObject({status:'completed',progress:'Check the app result',answer:expect.stringMatching(/might have run/)});
    expect(await f.detail(unresolved)).toMatchObject({status:'completed',progress:'Check the app result'});
    const response=await f.server.inject({method:'GET',url:`${f.path}/runs/${unresolved}/events`});
    expect(response.json().events.some((event:{type:string})=>event.type.startsWith('TOOL_CALL'))).toBe(false);
    expect(await f.domainRows()).toHaveLength(0);
    expect(f.dispatch).not.toHaveBeenCalled();
  });

});
