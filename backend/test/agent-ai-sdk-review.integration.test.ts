import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { sql } from 'kysely';
import { describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import { CampusDatesController } from '../src/campus-dates/campus-dates.controller.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createCampusDatesFixture } from './campus-dates.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

const model = 'calendar-fixture';
const fields = {
  title: 'Fictional course welcome',
  description: 'Informational planning date for the isolated SDK test.',
  starts_on: '2027-05-06',
  category_label: 'Campus planning',
};

type ProviderRequest = {
  model: string;
  tools?: Array<{ function: { name: string } }>;
  messages: Array<{ role: string; tool_call_id?: string; content?: string }>;
};

describe.skipIf(!isolated)('AI SDK through the authorized Chat runner', () => {
  it('discovers and stages a Calendar effect, then writes exactly once after confirmation', async () => {
    const requests: ProviderRequest[] = [];
    const calls = [
      { id: 'calendar-discovery', name: 'find_tools', input: { query: 'publish important date in campus Calendar' } },
      { id: 'calendar-proposal', name: 'publish_campus_date', input: fields },
    ];
    // Exercise the real SDK HTTP adapter. The only model host is a loopback fixture.
    const respondToModel = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      const call = calls[requests.length];
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions' || !call) {
        response.writeHead(400).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ProviderRequest);
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        id: `fixture-${call.id}`,
        model,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{
          id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) },
        }] } }],
      }));
    };
    const provider = createServer((request, response) => {
      void respondToModel(request, response).catch(() => response.writeHead(400).end());
    });
    const db = new DatabaseService();
    let agent: AgentService | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        provider.once('error', reject);
        provider.listen(0, '127.0.0.1', resolve);
      });
      const address = provider.address();
      if (!address || typeof address === 'string') throw new Error('Provider fixture did not bind to loopback.');
      vi.stubEnv('AGENT_ENABLED', 'true');
      vi.stubEnv('AGENT_PROVIDER', 'openai-compatible');
      vi.stubEnv('AGENT_MODEL', model);
      vi.stubEnv('AGENT_BASE_URL', `http://127.0.0.1:${address.port}/v1`);
      vi.stubEnv('AGENT_API_KEY', undefined);

      const dates = await createCampusDatesFixture(db);
      await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', dates.owner.id).execute();
      const sessionHash = randomUUID(), now = new Date();
      await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: dates.owner.id,
        csrf_token: randomUUID(), active_school_id: dates.schoolId, created_at: now, last_seen_at: now,
        expires_at: new Date(now.getTime() + 60_000), ip_hash: null }).execute();
      const request = (body: unknown = {}): AuthenticatedRequest => ({
        authUser: dates.owner, body, requestId: randomUUID(), ip: '127.0.0.1', sessionHash, cookies: {}, headers: {},
      }) as AuthenticatedRequest;
      const calendar = new CampusDatesController(dates.service);
      const publish = vi.spyOn(calendar, 'publish');
      const dispatch = vi.fn<AgentGateway['dispatch']>(async (capability, input, scope, _credentials, actionId) => {
        const command = capability.request?.(input, scope, actionId);
        if (command?.path === `/schools/${dates.schoolId}/campus-dates`) {
          if (command.method === 'GET') {
            const query = Object.fromEntries(Object.entries(command.query ?? {}).map(([key, value]) => [key, String(value)]));
            return dates.run(() => calendar.list(request(), dates.schoolId, query));
          }
          if (command.method === 'POST' && capability.name === 'publish_campus_date') {
            return dates.run(() => calendar.publish(request(), dates.schoolId, command.body));
          }
        }
        throw new Error('Only the owning Calendar API is available to this fixture.');
      });
      const memory = new AgentMemoryService(db);
      agent = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as unknown as AgentGateway, memory);
      const http = new AgentController(agent, memory);
      const { id: thread } = await http.create(request({ portal: 'principal' }));
      const message = { question: 'Publish a fictional important date in campus Calendar.', client_id: randomUUID() };
      const scenario = randomUUID(), simulationRun = randomUUID();
      const simulation: AuthenticatedRequest = { ...request(message), executionEnvironmentView: {
        mode: 'simulation', institution_id: dates.schoolId, scenario_id: scenario, run_id: simulationRun,
        namespace_id: `scenario:${scenario}:run:${simulationRun}` as const,
        virtual_clock: { now: now.toISOString(), time_zone: 'Asia/Kolkata' },
        source_snapshot_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
      } };
      await expect(http.send(simulation, thread)).rejects.toThrow('No Live service was contacted.');
      expect(requests).toHaveLength(0);
      expect(dispatch).not.toHaveBeenCalled();
      expect((await sql`SELECT id FROM agent_runs WHERE thread_id=${thread}::uuid`.execute(db)).rows).toHaveLength(0);

      const { run_id: runId } = await http.send(request(message), thread);

      const action = await vi.waitFor(async () => {
        const row = (await sql<{ id: string; status: string; input: { body: unknown }; dispatch_claimed_at: Date | null }>`
          SELECT id,status,input,dispatch_claimed_at FROM agent_actions WHERE run_id=${runId}::uuid`.execute(db)).rows[0];
        expect(row?.status).toBe('pending');
        return row!;
      }, { timeout: 5000 });
      expect(requests).toHaveLength(2);
      expect(requests[0]).toMatchObject({ model, tools: expect.arrayContaining([{ type: 'function', function: expect.objectContaining({ name: 'find_tools' }) }]) });
      expect(requests[1]).toMatchObject({ model,
        tools: expect.arrayContaining([{ type: 'function', function: expect.objectContaining({ name: 'publish_campus_date' }) }]),
        messages: expect.arrayContaining([expect.objectContaining({ role: 'tool', tool_call_id: 'calendar-discovery', content: expect.stringContaining('publish_campus_date') })]),
      });
      const publishedFields = { ...fields, ends_on: fields.starts_on };
      expect(action.input.body).toEqual(publishedFields);
      expect(action.dispatch_claimed_at).toBeNull();
      expect((await http.detail(request(), thread)).runs.find(run => run.id === runId)?.action).toMatchObject({
        id: action.id, capability: 'publish_campus_date', input: { body: publishedFields },
        contract: { effect: 'consequential', control: 'approval', presentation: 'action_review' },
      });
      const campusDates = () => db.selectFrom('campus_dates').selectAll().where('school_id', '=', dates.schoolId).execute();
      expect(await campusDates()).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();

      const confirm = () => http.decide(request({ decision: 'confirm' }), thread, action.id);
      const receipt = await confirm();
      expect(receipt).toMatchObject({ status: 'succeeded', receipt: { result: { ...publishedFields, school_id: dates.schoolId, state: 'published' } } });
      expect(await confirm()).toEqual(receipt);
      expect(await campusDates()).toEqual([expect.objectContaining({ title: fields.title, state: 'published' })]);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(2);
    } finally {
      agent?.onModuleDestroy();
      vi.unstubAllEnvs();
      await db.destroy();
      provider.closeAllConnections();
      await new Promise<void>(resolve => provider.close(() => resolve()));
    }
  });
});
