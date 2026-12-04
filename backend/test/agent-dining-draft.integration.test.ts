import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { DiningController } from '../src/dining/dining.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { createDiningFixture } from './dining.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'dining-draft-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const command = (expected_revision = 0) => ({ command_id: randomUUID(), expected_revision });
const call = (name: string, args: Record<string, unknown>): Providers.ModelReply => ({
  text: '', calls: [{ id: name, name, arguments: args }],
});

describe.skipIf(!isolated)('Reviewed Assistant creation through the Dining owner', () => {
  let db: DatabaseService;
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'dining-draft-fixture');
  });
  beforeEach(() => complete.mockReset());
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function fixture() {
    const f = await createDiningFixture(db);
    const { user, schoolId, dining } = f;
    const spaceFields = { campus_id: f.campusId, name: 'Synthetic serving hall', code: 'SERVE', kind: 'other' };
    const { place, service } = await f.run(async () => {
      const place = await f.topology.createSpace(user, schoolId, spaceFields, resourceLoanRequest(user));
      if (typeof place.id !== 'string') throw new Error('Fixture did not create a canonical serving place.');
      const service = await dining.saveService(user, schoolId, { ...command(), name: 'Synthetic dining service',
        coordinator_person_id: f.custodianPersonId, space_id: place.id });
      return { place: { id: place.id, revision: place.revision }, service };
    });
    const window = { starts_at: new Date(Date.parse(f.now) + 3_600_000).toISOString(),
      ends_at: new Date(Date.parse(f.now) + 7_200_000).toISOString() };
    const sessions = () => db.selectFrom('dining_sessions').selectAll().where('school_id', '=', schoolId).execute();
    return { ...f, place, spaceFields, service, window, sessions };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function chat(f: Fixture) {
    const { user, schoolId } = f;
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', user.id).execute();
    const sessionHash = randomUUID(), now = new Date();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: user.id, active_school_id: schoolId,
      csrf_token: randomUUID(), created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 120_000), ip_hash: null }).execute();
    const request = (body: unknown = {}): AuthenticatedRequest => ({ ...resourceLoanRequest(user), body, requestId: randomUUID(),
      host: 'dining.fixture.example.test', protocol: 'https', sessionHash, cookies: {}, headers: {} });
    const diningApi = new DiningController(f.dining);
    const writes = vi.fn();
    const dispatch: AgentGateway['dispatch'] = (cap, input, scope, _credentials, actionId) => {
      const operation = cap.request!(input, scope, actionId);
      const path = operation.path.replace(`/schools/${schoolId}/`, '');
      const query = Object.fromEntries(Object.entries(operation.query ?? {}).filter(([, v]) => v !== undefined)
        .map(([key, value]) => [key, String(value)]));
      return f.run(async () => {
        if (operation.method === 'GET' && path === 'dining/workspace') return diningApi.workspace(request(), schoolId, query);
        if (operation.method === 'GET' && path === 'dining/options') return diningApi.options(request(), schoolId, query);
        if (operation.method === 'GET' && path === `dining/services/${f.service.id}/session-draft-basis`) {
          return diningApi.sessionDraftBasis(request(), schoolId, f.service.id, query);
        }
        if (operation.method === 'POST' && path === 'dining/sessions') {
          writes(operation.body);
          return diningApi.createSession(request(operation.body), schoolId);
        }
        throw new Error('Unexpected Dining route.');
      });
    };
    const memory = new AgentMemoryService(db);
    const service = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as AgentGateway, memory);
    const api = new AgentController(service, memory);
    return { api, service, request, writes };
  }

  async function review(f: Fixture, assistant: Awaited<ReturnType<typeof chat>>, useSelectors: boolean) {
    const { api, request } = assistant;
    const thread = (await api.create(request({ portal: 'principal' }))).id;
    complete.mockResolvedValueOnce(call('find_tools', { query: 'find_dining_services' }))
      .mockResolvedValueOnce(call('find_dining_services', { search: 'Synthetic dining' }));
    if (useSelectors) {
      complete.mockResolvedValueOnce(call('find_tools', { query: 'find_dining_draft_choices' }))
        .mockResolvedValueOnce(call('find_dining_draft_choices', { id: f.service.id }));
    }
    complete.mockResolvedValueOnce(call('find_tools', { query: 'create_dining_menu_draft' }))
      .mockResolvedValueOnce(call('create_dining_menu_draft', { id: f.service.id, ...f.window,
        ...(useSelectors ? { operator_person_id: f.borrowerPersonId, space_id: f.place.id } : {}),
        label: 'One-time lunch', menu_text: 'Rice and vegetables' }));
    const runId = (await api.send(request({ question: 'Prepare a one-time Dining menu draft for review.', client_id: randomUUID() }), thread)).run_id;
    const action = await vi.waitFor(async () => {
      const run = (await api.detail(request(), thread)).runs.find(value => value.id === runId);
      const recentToolOutput = complete.mock.lastCall?.[0].filter(message => message.role === 'tool').slice(-4)
        .map(message => `${message.name}: ${message.content.slice(0, 700)}`).join('\n');
      expect(run?.action?.status, `${run?.answer}\n${recentToolOutput}`).toBe('pending');
      return run!.action!;
    }, { timeout: 5000 });
    return { action, confirm: () => api.decide(request({ decision: 'confirm' }), thread, action.id) };
  }

  it('uses scoped choices and creates one unpublished session after exact approval', async () => {
    const f = await fixture(), assistant = await chat(f);
    try {
      const { action, confirm } = await review(f, assistant, true);
      expect(action.contract.control).toBe('approval');
      expect(action.input).toMatchObject({ id: f.service.id, service_revision: 1, operator_person_id: f.borrowerPersonId,
        space_id: f.place.id, body: { ...f.window, operator: 'Sana Borrower', service: 'Synthetic dining service',
          serving_place: expect.stringContaining('Synthetic serving hall'), label: 'One-time lunch', menu_text: 'Rice and vegetables' } });
      expect(await f.sessions()).toEqual([]);
      expect(assistant.writes).not.toHaveBeenCalled();
      const accepted = await confirm();
      expect(accepted).toMatchObject({ status: 'succeeded', receipt: {
        href: `/areas/dining?session_id=${action.id}`, result: { id: action.id, revision: 1, kind: 'session', state: 'draft' },
      } });
      expect(await confirm()).toEqual(accepted);
      expect(assistant.writes).toHaveBeenCalledTimes(1);
      expect(await f.sessions()).toMatchObject([{ id: action.id, state: 'draft', published_at: null, service_id: f.service.id,
        operator_person_id: f.borrowerPersonId, space_id: f.place.id, current_count_receipt_id: null, weekly_plan_id: null }]);
      expect(await f.run(() => f.dining.detail(f.user, f.schoolId, action.id))).toMatchObject({
        count_total: null, venue_reserved: false, availability_only: true,
      });
    } finally { assistant.service.onModuleDestroy(); }
  }, 30_000);

  it('discards a stale review if the owner changes the Dining service before confirmation', async () => {
    const f = await fixture(), assistant = await chat(f);
    try {
      const { action, confirm } = await review(f, assistant, false);
      expect(action.input).toMatchObject({ operator_person_id: f.custodianPersonId, space_id: f.place.id });
      await f.run(() => f.dining.saveService(f.user, f.schoolId, { ...command(1), id: f.service.id, name: 'Renamed dining service',
        coordinator_person_id: f.custodianPersonId, space_id: f.place.id, reason: 'Update the reviewed service name' }));
      expect(await confirm()).toMatchObject({ status: 'stale' });
      expect(assistant.writes).not.toHaveBeenCalled();
      expect(await f.sessions()).toEqual([]);
    } finally { assistant.service.onModuleDestroy(); }
  }, 30_000);

  it('checks authority, explicit place removal and place drift in the native owner', async () => {
    const f = await fixture();
    await f.run(async () => {
      await expect(f.dining.sessionDraftBasis(f.borrower, f.schoolId, f.service.id, f.window)).rejects.toThrow(/authority/u);
      await expect(f.dining.sessionDraftBasis(f.user, f.schoolId, f.service.id, {
        ...f.window, operator_person_id: randomUUID(),
      })).rejects.toThrow(/current campus app access/u);
      await expect(f.dining.sessionDraftBasis(f.user, f.schoolId, f.service.id, {
        ...f.window, ends_at: f.window.starts_at,
      })).rejects.toThrow(/serving hours/u);
      const basis = await f.dining.sessionDraftBasis(f.user, f.schoolId, f.service.id, f.window);
      expect(await f.dining.sessionDraftBasis(f.user, f.schoolId, f.service.id, { ...f.window, no_place: '1' }))
        .toMatchObject({ place: null, operator: { id: f.custodianPersonId } });
      expect(await f.sessions()).toEqual([]);
      await f.topology.updateSpace(f.user, f.schoolId, f.place.id, { ...f.spaceFields, name: 'Renamed serving hall',
        expected_revision: f.place.revision }, resourceLoanRequest(f.user));
      const input = { ...command(), ...f.window, service_id: f.service.id, service_expected_revision: f.service.revision,
        operator_person_id: f.custodianPersonId, space_id: f.place.id, label: 'One-time lunch', menu_text: 'Rice and vegetables' };
      await expect(f.dining.createSession(f.user, f.schoolId, { ...input, expected_draft_basis: basis.basis_hash })).rejects.toThrow(/place changed/u);
      expect(await f.sessions()).toEqual([]);
      const manual = await f.dining.createSession(f.user, f.schoolId, input);
      expect(await f.dining.createSession(f.user, f.schoolId, input)).toEqual(manual);
      expect(await f.sessions()).toMatchObject([{ id: manual.id, state: 'draft' }]);
    });
  }, 30_000);
});
