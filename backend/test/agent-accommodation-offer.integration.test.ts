import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AccommodationController } from '../src/facilities/accommodation/accommodation.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createAccommodationFixture } from './accommodation.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock('../src/agent/providers.js', async importOriginal => {
  const actual = await importOriginal<typeof Providers>();
  return { ...actual, createAgentModel: () => ({ provider: 'ollama', model: 'accommodation-offer-fixture', complete }) };
});
const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

const listName = 'my_accommodation_stays';
const detailName = 'accommodation_stay';
const respondName = 'respond_to_accommodation_offer';
const roomLabel = 'Fictional campus guest room';
const instructions = 'Use the fictional shared reception desk.';
const note = 'I reviewed the room and the planned dates.';
const command = (expected_revision = 0) => ({ command_id: randomUUID(), expected_revision });
const tool = (name: string, args: Record<string, unknown>): Providers.ModelReply => ({ text: '', calls: [{ id: name, name, arguments: args }] });
const list = () => tool(listName, { search: 'guest room' });
const reply = (id: string, response: 'accept' | 'decline' = 'accept') => tool(respondName, { record_id: id, response, note });
const say = (text: string): Providers.ModelReply => ({ text, calls: [] });

describe.skipIf(!isolated)('Accommodation offers through the Assistant and their existing owner', () => {
  let db: DatabaseService;

  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'accommodation-offer-fixture');
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });
  beforeEach(() => complete.mockReset());

  async function fixture(options: { actor?: 'resident' | 'coordinator'; loseResponse?: boolean } = {}) {
    const setup = await createAccommodationFixture(db);
    const { schoolId, user: coordinator, borrower: resident, accommodation } = setup;
    const controller = new AccommodationController(accommodation);
    const actor = options.actor === 'coordinator' ? coordinator : resident;
    const stay = await setup.run(async () => {
      const space = await setup.topology.createSpace(coordinator, schoolId, {
        campus_id: setup.campusId, name: roomLabel, code: `STAY-${randomUUID().slice(0, 8)}`,
        kind: 'residential_room', capacity: null, is_bookable: false,
      }, resourceLoanRequest(coordinator));
      const type = await accommodation.saveRoomType(coordinator, schoolId, { ...command(), name: 'Temporary resident',
        default_capacity: 1, allocation_mode: 'whole_room' });
      const room = await accommodation.saveRoom(coordinator, schoolId, { ...command(), space_id: space.id, room_type_id: type.id,
        sleeping_capacity: 1, allocation_mode: 'whole_room' });
      return accommodation.offer(coordinator, schoolId, {
        ...command(), room_id: room.id, arrangement_basis: 'resident_offer', resident_person_id: setup.borrowerPersonId,
        coordinator_person_id: setup.custodianPersonId, recorder_person_id: setup.custodianPersonId,
        starts_at: new Date(Date.parse(setup.now) - 60_000).toISOString(),
        ends_at: new Date(Date.parse(setup.now) + 3_600_000).toISOString(), instructions, access_mode: 'no_tracked_item',
      });
    });
    // Keep the real current person link. Set the independent Assistant entitlement on the synthetic account.
    await db.updateTable('school_memberships').set({ role: 'admin' }).where('school_id', '=', schoolId).where('user_id', '=', actor.id).execute();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
    const sessionHash = randomUUID(), now = new Date();
    await db.insertInto('auth_sessions').values({ token_hash: sessionHash, user_id: actor.id, csrf_token: randomUUID(), active_school_id: schoolId,
      created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 90_000), ip_hash: null }).execute();
    const request = (body: unknown = {}): AuthenticatedRequest => ({ ...resourceLoanRequest(actor), body, requestId: randomUUID(),
      host: 'accommodation.fixture.example.test', protocol: 'https', sessionHash, cookies: {},
      headers: {} });
    const apiPath = `/schools/${schoolId}/facilities/accommodation`, ownerPost = vi.fn();
    const dispatch = vi.fn<AgentGateway['dispatch']>(async (capability, input, scope, credentials, actionId) => {
      expect(scope.schoolId).toBe(schoolId);
      expect(credentials.actorId).toBe(actor.id);
      const operation = capability.request?.(input, scope, actionId);
      if (operation?.method === 'GET' && operation.path === `${apiPath}/workspace`) {
        const query = Object.fromEntries(Object.entries(operation.query ?? {}).map(([key, value]) => [key, String(value)]));
        return setup.run(() => controller.workspace(request(), schoolId, query));
      }
      if (operation?.method === 'GET' && operation.path === `${apiPath}/stays/${stay.id}`) {
        return setup.run(() => controller.detail(request(), schoolId, stay.id, {}));
      }
      if (operation?.method === 'POST' && operation.path === `${apiPath}/stays/${stay.id}/actions`) {
        ownerPost(operation.body);
        const result = await setup.run(() => controller.act(request(operation.body), schoolId, stay.id));
        if (options.loseResponse) throw new Error('Synthetic response lost after the owning command committed.');
        return result;
      }
      throw new Error('Unexpected Accommodation owning route.');
    });
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as unknown as AgentGateway, memory);
    const api = new AgentController(agent, memory), { id: thread } = await api.create(request({ portal: 'principal' }));
    const run = async (...replies: Providers.ModelReply[]) => {
      for (const response of replies) complete.mockResolvedValueOnce(response);
      return (await api.send(request({ question: 'Help with my guest room offer and accommodation dates.', client_id: randomUUID() }), thread)).run_id;
    };
    const detail = async (runId: string) => (await api.detail(request(), thread)).runs.find(run => run.id === runId);
    const completed = async (runId: string) => vi.waitFor(async () => {
      const turn = await detail(runId);
      expect(turn?.status).toBe('completed');
      return turn;
    }, { timeout: 5000 });
    const stage = async (response: 'accept' | 'decline' = 'accept') => {
      const runId = await run(list(), reply(stay.id, response));
      const action = await vi.waitFor(async () => {
        const turn = await detail(runId);
        expect(turn?.status).toBe('confirmation');
        expect(turn?.action?.status).toBe('pending');
        return turn!.action!;
      }, { timeout: 5000 });
      return { runId, action };
    };
    const ownerState = () => setup.run(() => accommodation.detail(resident, schoolId, stay.id));
    const ownerReceipts = () => db.selectFrom('accommodation_receipts').select(['action', 'revision', 'response', 'response_for'])
      .where('school_id', '=', schoolId).where('stay_id', '=', stay.id).orderBy('revision').execute();
    const decide = (id: string, decision: 'confirm' | 'reject' = 'confirm') => api.decide(request({ decision }), thread, id);
    return { setup, schoolId, coordinator, resident, stay, controller, api, thread, request, run, stage, completed, ownerState,
      ownerReceipts, ownerPost, dispatch, decide, close: () => agent.onModuleDestroy() };
  }

  it('reviews the exact room and terms, records one resident acceptance, and retains its original receipt', async () => {
    const f = await fixture();
    try {
      const { action } = await f.stage();
      expect(action).toMatchObject({ capability: respondName, input: { id: f.stay.id, body: {
        response: 'accept', resident: 'Sana Borrower', room: roomLabel, planned_starts_at: expect.any(String),
        planned_ends_at: expect.any(String), instructions, expected_revision: 1, note,
      } }, contract: { control: 'approval' } });
      expect(f.ownerPost).not.toHaveBeenCalled();
      expect(await f.ownerState()).toMatchObject({ state: 'offered', revision: 1 });

      const accepted = await f.decide(action.id);
      expect(accepted).toMatchObject({ status: 'succeeded', receipt: { href: `/areas/accommodation?stay_id=${f.stay.id}`,
        result: { id: f.stay.id, state: 'accepted', revision: 2, actual_move_in_at: null, actual_move_out_at: null, access_loans: [] } } });
      expect(await f.setup.run(() => f.controller.confirmation(f.request(), f.schoolId, f.stay.id, action.id)))
        .toMatchObject({ state: 'accepted', result: { id: f.stay.id, revision: 2 } });
      expect(await f.ownerReceipts()).toMatchObject([{ action: 'offered', revision: 1 },
        { action: 'accepted', revision: 2, response: null, response_for: null }]);
      await f.setup.run(() => f.setup.accommodation.act(f.coordinator, f.schoolId, f.stay.id, {
        ...command(2), action: 'move_in', observed_at: f.setup.now,
      }));
      expect(await f.ownerState()).toMatchObject({ revision: 3, actual_move_in_at: f.setup.now });
      expect(await f.decide(action.id)).toEqual(accepted);
      expect(f.ownerPost).toHaveBeenCalledTimes(1);
    } finally { f.close(); }
  });

  it('keeps a dismissed review inert and refuses a stale confirmation after a manual response', async () => {
    const f = await fixture();
    try {
      const dismissed = await f.stage('decline');
      expect(await f.decide(dismissed.action.id, 'reject')).toMatchObject({ status: 'rejected' });
      expect(await f.ownerState()).toMatchObject({ state: 'offered', revision: 1 });
      const { action } = await f.stage('accept');
      await f.setup.run(() => f.setup.accommodation.act(f.resident, f.schoolId, f.stay.id, {
        ...command(1), action: 'decline',
      }));
      expect(await f.decide(action.id)).toMatchObject({ status: 'stale' });
      expect(f.ownerPost).not.toHaveBeenCalled();
      expect(await f.ownerReceipts()).toMatchObject([{ action: 'offered', revision: 1 },
        { action: 'declined', revision: 2, response: null, response_for: null }]);
    } finally { f.close(); }
  });

  it('reports a response lost after dispatch as uncertain and exposes the authoritative owning receipt without replay', async () => {
    const f = await fixture({ loseResponse: true });
    try {
      const { action } = await f.stage('decline');
      const uncertain = await f.decide(action.id);
      expect(uncertain).toMatchObject({ status: 'uncertain' });
      expect(await f.ownerState()).toMatchObject({ state: 'declined', revision: 2, actual_move_in_at: null });
      expect(await f.setup.run(() => f.controller.confirmation(f.request(), f.schoolId, f.stay.id, action.id)))
        .toMatchObject({ state: 'accepted', result: { id: f.stay.id, revision: 2 } });
      expect(await f.decide(action.id)).toEqual(uncertain);
      expect(f.ownerPost).toHaveBeenCalledTimes(1);
    } finally { f.close(); }
  });

  it('lets the assigned coordinator read and refuses a response on the resident’s behalf', async () => {
    const f = await fixture({ actor: 'coordinator' });
    try {
      const runId = await f.run(list(), reply(f.stay.id), say('Only the resident can respond to their offer.'));
      const completed = await f.completed(runId);
      expect(completed).toMatchObject({ action: null, evidence: [expect.objectContaining({ capability: listName }),
        expect.objectContaining({ capability: detailName })] });
      expect(complete.mock.calls[2]?.[0].findLast((message: Providers.ModelMessage) => message.role === 'tool')?.content)
        .toContain('Only the signed-in resident');
      expect(f.ownerPost).not.toHaveBeenCalled();
      expect(await f.ownerState()).toMatchObject({ state: 'offered', revision: 1 });
    } finally { f.close(); }
  });

  it('makes a previously authorized review stale when its owning response route stops accepting operations', async () => {
    const f = await fixture();
    try {
      const { action } = await f.stage();
      const invitation = await sql<{ message_id: string }>`SELECT coordination_receipt->>'message_id' AS message_id
        FROM accommodation_stays WHERE school_id=${f.schoolId}::uuid AND id=${f.stay.id}::uuid`.execute(db);
      await f.setup.run(() => db.transaction().execute(tx => f.setup.core.recordMessageOutcome(tx, {
        school_id: f.schoolId, message_id: invitation.rows[0]!.message_id, state: 'dead_letter', actor: null,
        source_outbox_event_id: null, code: 'isolated_delivery_fault', explanation: 'A synthetic resident invitation delivery failure.',
        response: null, occurred_at: f.setup.now, idempotency_key: randomUUID(),
      })));
      expect(await f.ownerState()).toMatchObject({ state: 'offered', revision: 1, route_unavailable: true, allowed_actions: { accept: false } });
      expect(await f.decide(action.id)).toMatchObject({ status: 'stale' });
      expect(f.ownerPost).not.toHaveBeenCalled();
      expect(await f.ownerReceipts()).toMatchObject([{ action: 'offered', revision: 1 }]);
    } finally { f.close(); }
  });

  it('resolves the exact offer for a read request and excludes linked private owner data', async () => {
    const f = await fixture();
    try {
      const runId = await f.run(list(), tool(detailName, { id: f.stay.id }),
        say('The exact offer is available.'));
      const completed = await f.completed(runId);
      expect(completed).toMatchObject({ action: null, evidence: [expect.objectContaining({ capability: listName }),
        expect.objectContaining({ capability: detailName, href: `/areas/accommodation?stay_id=${f.stay.id}` })] });
      expect(complete.mock.calls[0]?.[1]).toEqual(expect.arrayContaining([expect.objectContaining({ name: listName })]));
      const steps = await sql<{ result: unknown }>`SELECT result FROM agent_tool_steps WHERE run_id=${runId}::uuid AND capability=${detailName}`.execute(db);
      expect(steps.rows).toEqual([{ result: expect.objectContaining({ id: f.stay.id, room: { label: roomLabel }, instructions,
        actual_move_in_at: null, actual_move_out_at: null }) }]);
      expect(steps.rows[0]?.result).not.toHaveProperty('access_loans');
      expect(steps.rows[0]?.result).not.toHaveProperty('history');
      expect(steps.rows[0]?.result).not.toHaveProperty('resident.id');
      expect(f.ownerPost).not.toHaveBeenCalled();
      expect(await f.ownerReceipts()).toMatchObject([{ action: 'offered', revision: 1 }]);
    } finally { f.close(); }
  });
});
