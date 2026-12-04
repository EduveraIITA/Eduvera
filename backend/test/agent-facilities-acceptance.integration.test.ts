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
import { FacilitiesController } from '../src/facilities/facilities.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { createFacilitiesFixture } from './facilities.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'facilities-acceptance-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const action = 'accept_facilities_repair';
const note = 'I can take this repair after the morning round.';
const command = (expected_revision = 0) => ({ command_id: randomUUID(), expected_revision });
const call = (name: string, args: Record<string, unknown>): Providers.ModelReply => ({
  text: '', calls: [{ id: name, name, arguments: args }],
});

describe.skipIf(!isolated)('Assistant acceptance of an assigned Facilities repair', () => {
  let db: DatabaseService;
  beforeAll(() => {
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'facilities-acceptance-fixture');
    db = new DatabaseService();
  });
  beforeEach(() => complete.mockReset());
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  async function fixture(assignedToOwner = true) {
    const f = await createFacilitiesFixture(db);
    const { schoolId, user } = f;
    const repair = await f.run(async () => {
      await f.facilities.saveSettings(user, schoolId, { ...command(), verifier_mode: 'reporter',
        handler_person_id: assignedToOwner ? f.custodianPersonId : f.borrowerPersonId });
      return f.facilities.report(assignedToOwner ? f.borrower : user, schoolId, {
        ...command(), problem: 'Synthetic dripping window', location_note: 'Fixture room 17',
      });
    });
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', user.id).execute();
    const sessionHash = randomUUID(), otherSessionHash = randomUUID(), now = new Date();
    await db.insertInto('auth_sessions').values([sessionHash, otherSessionHash].map(token_hash => ({
      token_hash, user_id: user.id, active_school_id: schoolId, csrf_token: randomUUID(), created_at: now,
      last_seen_at: now, expires_at: new Date(now.getTime() + 120_000), ip_hash: null,
    }))).execute();
    const request = (body: unknown = {}, session: string = sessionHash): AuthenticatedRequest => ({
      ...resourceLoanRequest(user), body, requestId: randomUUID(), host: 'facilities.fixture.example.test',
      protocol: 'https', sessionHash: session, cookies: {}, headers: {},
    });
    const owner = new FacilitiesController(f.facilities);
    const receipts = () => db.selectFrom('facilities_repair_receipts').select(['revision', 'action', 'note', 'handler_person_id'])
      .where('repair_id', '=', repair.id).orderBy('revision').execute();
    const writes = vi.fn();
    const fault: { loseWriteReply: boolean; confirmation: 'owning' | 'missing' | 'wrong_revision' } = {
      loseWriteReply: false, confirmation: 'owning',
    };
    const dispatch: AgentGateway['dispatch'] = (capability, input, scope, _credentials, actionId) => {
      const operation = capability.request!(input, scope, actionId);
      const path = operation.path.replace(`/schools/${schoolId}/`, '');
      const exact = `facilities/repairs/${repair.id}`;
      const query = Object.fromEntries(Object.entries(operation.query ?? {}).filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]));
      return f.run(async () => {
        if (operation.method === 'GET' && path === 'facilities/workspace') return owner.workspace(request(), schoolId, query);
        if (operation.method === 'GET' && path === exact) return owner.detail(request(), schoolId, repair.id, query);
        if (operation.method === 'GET' && path === `${exact}/confirmation`) {
          if (fault.confirmation === 'missing') return { state: 'not_found' };
          const result = await owner.confirmation(request(), schoolId, repair.id, query.command_id!);
          return fault.confirmation === 'wrong_revision' && result.state === 'accepted'
            ? { ...result, result: { ...result.result, revision: 77 } } : result;
        }
        if (operation.method === 'POST' && path === `${exact}/actions`) {
          writes(operation.body);
          const result = await owner.act(request(operation.body), schoolId, repair.id);
          if (fault.loseWriteReply) throw new Error('Synthetic loss of the exact successful owning response.');
          return result;
        }
        throw new Error('Unexpected Facilities operation.');
      });
    };
    const start = () => {
      const memory = new AgentMemoryService(db);
      const service = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as AgentGateway, memory);
      return { api: new AgentController(service, memory), close: () => service.onModuleDestroy() };
    };
    const runtime = start();
    const thread = (await runtime.api.create(request({ portal: 'principal' }))).id;
    const detail = async (runId: string) => (await runtime.api.detail(request(), thread)).runs.find(run => run.id === runId);
    const stage = async () => {
      complete.mockResolvedValueOnce(call('find_tools', { query: 'find_facilities_repairs' }))
        .mockResolvedValueOnce(call('find_facilities_repairs', { search: 'dripping window' }))
        .mockResolvedValueOnce(call('find_tools', { query: action }))
        .mockResolvedValueOnce(call(action, { id: repair.id, note }))
        .mockResolvedValue({ text: 'Only the assigned handler can accept this repair.', calls: [] });
      const { run_id } = await runtime.api.send(request({ question: 'Accept responsibility for the dripping window with my note.', client_id: randomUUID() }), thread);
      return run_id;
    };
    const review = async () => {
      const runId = await stage();
      return vi.waitFor(async () => {
        const run = await detail(runId);
        expect(run?.action?.status, run?.answer).toBe('pending');
        return { runId, review: run!.action! };
      }, { timeout: 5000 });
    };
    return { ...f, runtime, thread, request, otherSessionHash, repair, detail, stage, review, start, receipts, writes, fault };
  }

  it('reviews exact responsibility and records one owning acceptance across approval retries', async () => {
    const f = await fixture();
    try {
      const { review } = await f.review();
      expect(review.contract.control).toBe('approval');
      expect(review.input).toMatchObject({ id: f.repair.id, handler_id: f.custodianPersonId,
        body: { note, repair: 'Synthetic dripping window', location: 'Fixture room 17', expected_revision: 1, previous_status: 'reported' } });
      expect(await f.receipts()).toMatchObject([{ revision: 1, action: 'reported' }]);
      expect(f.writes).not.toHaveBeenCalled();
      const decide = () => f.runtime.api.decide(f.request({ decision: 'confirm' }), f.thread, review.id);
      const accepted = await decide();
      expect(accepted).toMatchObject({ status: 'succeeded', receipt: { result: { id: f.repair.id, revision: 2, action: 'accepted', state: 'accepted' } } });
      expect(await decide()).toEqual(accepted);
      expect(f.writes).toHaveBeenCalledTimes(1);
      expect(await f.receipts()).toMatchObject([{ revision: 1, action: 'reported' },
        { revision: 2, action: 'accepted', note, handler_person_id: f.custodianPersonId }]);
    } finally { f.runtime.close(); }
  }, 30_000);

  it('does not prepare a review for a principal who is not the assigned handler', async () => {
    const f = await fixture(false);
    try {
      const runId = await f.stage();
      await vi.waitFor(async () => expect(await f.detail(runId)).toMatchObject({ status: 'completed', action: null }));
      expect(complete.mock.lastCall?.[0].filter(message => message.role === 'tool').at(-1)?.content).toContain('access_denied');
      expect(f.writes).not.toHaveBeenCalled();
      expect(await f.receipts()).toMatchObject([{ revision: 1, action: 'reported' }]);
    } finally { f.runtime.close(); }
  }, 30_000);

  it('discards a stale approval before dispatch when the repair is accepted manually first', async () => {
    const f = await fixture();
    try {
      const { review } = await f.review();
      await f.run(() => f.facilities.act(f.user, f.schoolId, f.repair.id, { ...command(1), action: 'accept', note: 'Manual acceptance.' }));
      expect(await f.runtime.api.decide(f.request({ decision: 'confirm' }), f.thread, review.id)).toMatchObject({ status: 'stale' });
      expect(f.writes).not.toHaveBeenCalled();
      expect(await f.receipts()).toMatchObject([{ revision: 1, action: 'reported' }, { revision: 2, action: 'accepted', note: 'Manual acceptance.' }]);
    } finally { f.runtime.close(); }
  }, 30_000);

  it('recovers the original owning receipt after restart without replaying an uncertain write', async () => {
    const f = await fixture();
    let restarted: ReturnType<typeof f.start> | undefined;
    try {
      const { review, runId } = await f.review();
      f.fault.loseWriteReply = true;
      f.fault.confirmation = 'missing';
      const first = await f.runtime.api.decide(f.request({ decision: 'confirm' }), f.thread, review.id);
      expect(first).toMatchObject({ status: 'uncertain' });
      const nativeProof = await f.run(() => f.facilities.confirmation(f.user, f.schoolId, f.repair.id, review.id));
      expect(nativeProof).toMatchObject({ state: 'accepted', result: { id: f.repair.id, revision: 2, action: 'accepted' } });
      f.runtime.close();
      restarted = f.start();
      const decide = (session?: string) => restarted!.api.decide(f.request({ decision: 'confirm' }, session), f.thread, review.id);
      await expect(decide(f.otherSessionHash)).rejects.toThrow(/another session or scope/u);
      expect(await decide()).toEqual(first);
      f.fault.confirmation = 'wrong_revision';
      expect(await decide()).toEqual(first);
      f.fault.confirmation = 'owning';
      const [left, right] = await Promise.all([decide(), decide()]);
      expect(left).toEqual(right);
      expect(left).toMatchObject({ status: 'succeeded', receipt: { result: { id: f.repair.id, revision: 2, action: 'accepted', state: 'accepted' } } });
      expect((await restarted.api.detail(f.request(), f.thread)).runs.find(run => run.id === runId)).toMatchObject({
        status: 'completed', action: { status: 'succeeded' },
      });
      expect(f.writes).toHaveBeenCalledTimes(1);
      expect(await f.receipts()).toHaveLength(2);
      expect((await sql`SELECT action FROM audit_events WHERE target_id=${runId}::uuid AND action='agent.action.succeeded'`.execute(db)).rows).toHaveLength(1);
    } finally { f.runtime.close(); restarted?.close(); }
  }, 30_000);
});
