import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import { operationsParityCapabilities } from '../src/agent/operations-parity-catalogue.js';
import type * as Providers from '../src/agent/providers.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { DiningController } from '../src/dining/dining.controller.js';
import { FacilitiesController } from '../src/facilities/facilities.controller.js';
import { ResourceLoansController } from '../src/resource-loans/resource-loans.controller.js';
import { RolesService } from '../src/roles/roles.service.js';
import { accommodationServices } from './accommodation.test-support.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { diningServices } from './dining.test-support.js';
import { createFacilitiesFixture } from './facilities.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'operations-parity-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const command = (expected_revision = 0) => ({ command_id: randomUUID(), expected_revision });
const call = (name: string, args: Record<string, unknown>): Providers.ModelReply => ({
  text: '', calls: [{ id: name, name, arguments: args }],
});
const capability = (name: string) => operationsParityCapabilities.find(item => item.name === name)!;
const project = (name: string, raw: unknown, input: Record<string, unknown> = {}) =>
  capability(name).sourceProjection!(raw, input, {} as never);

describe.skipIf(!isolated)('Assistant campus operations through owning APIs', () => {
  let db: DatabaseService;
  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'operations-parity-fixture');
  });
  beforeEach(() => complete.mockReset());
  afterAll(async () => { vi.unstubAllEnvs(); await db?.destroy(); });

  it('reviews exact Resources, Facilities and Dining changes before calling their owning writers', async () => {
    const f = await createFacilitiesFixture(db);
    const { schoolId, user, borrower } = f, { dining } = diningServices(db);
    const due = (days: number) => new Date(Date.parse(f.now) + days * 86_400_000).toISOString();
    const { loan, repair, diningService, session } = await f.run(async () => {
      const loan = await f.resources.issue(user, schoolId, {
        ...command(), holding_id: f.holdingId, borrower_person_id: f.borrowerPersonId,
        due_at: due(1), custody_confirmed: true, custody_purpose: 'Synthetic kit loan',
      });
      await f.facilities.saveSettings(user, schoolId, { ...command(), handler_person_id: f.custodianPersonId, verifier_mode: 'reporter' });
      const reported = await f.facilities.report(borrower, schoolId, {
        ...command(), problem: 'Fictional leaking window', location_note: 'Test room 17',
      });
      const repair = await f.facilities.act(user, schoolId, reported.id, { ...command(1), action: 'accept' });
      const diningService = await dining.saveService(user, schoolId, { ...command(), name: 'Fixture cafeteria', coordinator_person_id: f.custodianPersonId });
      const session = await dining.createSession(user, schoolId, { ...command(), service_id: diningService.id, service_expected_revision: 1,
        label: 'Fixture lunch', operator_person_id: f.custodianPersonId, starts_at: f.now,
        ends_at: new Date(Date.parse(f.now) + 3_600_000).toISOString(), menu_text: 'Lentils and rice' });
      return { loan, repair, diningService, session };
    });
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', user.id).execute();
    const sessionHash = randomUUID(), now = new Date();
    await db.insertInto('auth_sessions').values({
      token_hash: sessionHash, user_id: user.id, active_school_id: schoolId, csrf_token: randomUUID(),
      created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + 120_000), ip_hash: null,
    }).execute();
    const request = (body: unknown = {}): AuthenticatedRequest => ({
      ...resourceLoanRequest(user), body, requestId: randomUUID(), host: 'operations.fixture.example.test',
      protocol: 'https', sessionHash, cookies: {}, headers: {},
    });
    const resources = new ResourceLoansController(f.resources), facilities = new FacilitiesController(f.facilities), diningApi = new DiningController(dining);
    const writes = vi.fn();
    const dispatch: AgentGateway['dispatch'] = (cap, input, scope, _credentials, actionId) => {
      const operation = cap.request!(input, scope, actionId);
      const uri = operation.path.replace(`/schools/${schoolId}/`, '');
      const query = Object.fromEntries(Object.entries(operation.query ?? {}).filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]));
      return f.run(async () => {
        if (operation.method === 'GET') {
          if (uri === 'resources/workspace') return resources.workspace(request(), schoolId, query);
          if (uri === `resources/loans/${loan.id}`) return resources.detail(request(), schoolId, loan.id, query.view);
          if (uri === 'facilities/workspace') return facilities.workspace(request(), schoolId, query);
          if (uri === `facilities/repairs/${repair.id}`) return facilities.detail(request(), schoolId, repair.id, query);
          if (uri === 'dining/workspace') return diningApi.workspace(request(), schoolId, query);
          if (uri === `dining/services/${diningService.id}`) return diningApi.service(request(), schoolId, diningService.id, query);
          if (uri === `dining/sessions/${session.id}`) return diningApi.detail(request(), schoolId, session.id, query);
        }
        if (operation.method === 'POST') {
          writes(uri, operation.body);
          if (uri === `resources/loans/${loan.id}/due-date`) return resources.due(request(operation.body), schoolId, loan.id);
          const resolveQuestion = new RegExp(`^resources/loans/${loan.id}/questions/([^/]+)/resolve$`, 'u').exec(uri);
          if (resolveQuestion) return resources.resolve(request(operation.body), schoolId, loan.id, resolveQuestion[1]!);
          if (uri === `facilities/repairs/${repair.id}/actions`) return facilities.act(request(operation.body), schoolId, repair.id);
          if (uri === `dining/sessions/${session.id}/actions`) return diningApi.act(request(operation.body), schoolId, session.id);
        }
        throw new Error('Only the exact operations fixture routes are available.');
      });
    };
    const memory = new AgentMemoryService(db);
    const assistant = new AgentService(db, new RolesService(db), classPracticeServices(db).school, { dispatch } as AgentGateway, memory);
    const api = new AgentController(assistant, memory);
    try {
      const { id: thread } = await api.create(request({ portal: 'principal' }));
      async function review(question: string, search: string, ...replies: Providers.ModelReply[]) {
        complete.mockResolvedValueOnce(call('find_tools', { query: search }));
        for (const reply of replies) complete.mockResolvedValueOnce(reply);
        const { run_id } = await api.send(request({ question, client_id: randomUUID() }), thread);
        return vi.waitFor(async () => {
          const exact = (await api.detail(request(), thread)).runs.find(run => run.id === run_id);
          expect(exact?.action?.status, exact?.answer).toBe('pending');
          return exact!.action!;
        }, { timeout: 5000 });
      }
      const reviewLoan = await review('Extend the camera kit loan due time to the supplied new date, so filming can finish.',
        'resources loan due date managed',
        call('find_managed_resource_loans', { search: 'Camera kit' }),
        call('change_resource_loan_due_date', { record_id: loan.id, due_at: due(2), reason: 'Finish synthetic filming.' }));
      expect(reviewLoan.input).toMatchObject({ id: loan.id, body: {
        due_at: due(2), expected_revision: 1, previous_due_at: due(1), item: loan.title,
        borrower: loan.borrower.label, custodian: loan.custodian.label,
      } });
      expect(reviewLoan.contract.control).toBe('approval');
      expect(writes).not.toHaveBeenCalled();
      const accepted = await api.decide(request({ decision: 'confirm' }), thread, reviewLoan.id);
      expect(accepted).toMatchObject({ status: 'succeeded', receipt: { result: { due_at: due(2), revision: 2 } } });
      expect(await api.decide(request({ decision: 'confirm' }), thread, reviewLoan.id)).toEqual(accepted);
      expect(writes).toHaveBeenCalledTimes(1);

      const reviewRepair = await review('Set the window repair to waiting for parts with this note.',
        'facilities repair recorded progress update',
        call('find_facilities_repairs', { search: 'window' }),
        call('update_facilities_repair_progress', { record_id: repair.id, status: 'waiting', wait_reason: 'parts', note: 'Await the ordered seal.' }));
      expect(reviewRepair.input).toMatchObject({ id: repair.id, body: {
        expected_revision: 2, previous_status: 'accepted', note: 'Await the ordered seal.',
      } });
      expect(reviewRepair.contract.control).toBe('approval');
      expect(writes).toHaveBeenCalledTimes(1);
      expect(await api.decide(request({ decision: 'confirm' }), thread, reviewRepair.id)).toMatchObject({
        status: 'succeeded', receipt: { result: { state: 'waiting', revision: 3, wait_reason: 'parts' } },
      });
      expect(writes).toHaveBeenCalledTimes(2);
      const reviewMenu = await review('Publish the saved lunch menu for the fixture cafeteria.',
        'dining service sessions menu',
        call('find_dining_services', { search: 'Fixture cafeteria' }),
        call('dining_service_sessions', { id: diningService.id }),
        call('find_tools', { query: 'publish_dining_menu' }),
        call('publish_dining_menu', { id: session.id }));
      expect(reviewMenu.input).toMatchObject({ id: session.id, expected_revision: 1,
        body: { service: 'Fixture cafeteria', current: { menu_text: 'Lentils and rice', state: 'draft' } } });
      expect(writes).toHaveBeenCalledTimes(2);
      expect((await f.run(() => dining.detail(user, schoolId, session.id))).state).toBe('draft');
      expect(await api.decide(request({ decision: 'confirm' }), thread, reviewMenu.id)).toMatchObject({
        status: 'succeeded', receipt: { result: { id: session.id, revision: 2, kind: 'session', action: 'publish' } },
      });
      expect(writes).toHaveBeenCalledTimes(3);
      expect(await f.run(() => dining.detail(user, schoolId, session.id))).toMatchObject({
        state: 'published', revision: 2, count_total: null, venue_reserved: false,
      });
      const asked = await f.run(() => f.resources.ask(borrower, schoolId, loan.id, {
        ...command(2), kind: 'question', note: 'Could I borrow the kit for a further day?',
      }));
      const questionId = asked.questions[0]!.id;
      const reviewQuestion = await review('Close the kit question with my reply that the existing due time stands.',
        'find_managed_resource_loans',
        call('find_managed_resource_loans', { search: 'Camera kit' }),
        call('find_tools', { query: 'read_resource_loan_questions' }),
        call('read_resource_loan_questions', { id: loan.id }),
        call('find_tools', { query: 'resolve_resource_loan_question' }),
        call('resolve_resource_loan_question', { id: loan.id, question_id: questionId, note: 'The existing due time stands.' }));
      expect(reviewQuestion.input).toMatchObject({ id: loan.id, question_id: questionId, expected_revision: 3,
        body: { note: 'The existing due time stands.' } });
      expect(writes).toHaveBeenCalledTimes(3);
      expect(await api.decide(request({ decision: 'confirm' }), thread, reviewQuestion.id)).toMatchObject({
        status: 'succeeded', receipt: { result: { id: loan.id, revision: 4, question_id: questionId, status: 'resolved' } },
      });
      expect(writes).toHaveBeenCalledTimes(4);
      expect(await f.run(() => f.resources.detail(borrower, schoolId, loan.id, 'mine'))).toMatchObject({ due_at: due(2),
        outstanding_count: loan.outstanding_count, questions: [{ id: questionId, state: 'resolved' }] });
      await expect(f.run(() => dining.act(borrower, schoolId, session.id, { ...command(2), action: 'cancel', note: 'Unauthorized.' }))).rejects.toThrow();
      await expect(f.run(() => f.resources.changeDue(borrower, schoolId, loan.id, {
        ...command(4), due_at: due(3), reason: 'A borrower is not the named custodian.',
      }))).rejects.toThrow();
    } finally { assistant.onModuleDestroy(); }
  }, 30_000);

  it('projects real Dining plans and Accommodation rooms without writing or exposing unrestricted records', async () => {
    const f = await createFacilitiesFixture(db), { dining } = diningServices(db), { accommodation } = accommodationServices(db);
    const { user, schoolId } = f;
    await f.run(async () => {
      const service = await dining.saveService(user, schoolId, { ...command(), name: 'Synthetic canteen', coordinator_person_id: f.custodianPersonId });
      const startsOn = f.now.slice(0, 10);
      const plan = await dining.savePlan(user, schoolId, {
        ...command(), service_id: service.id, service_expected_revision: 1, label: 'Synthetic lunch', timezone: 'UTC',
        starts_on: startsOn, ends_on: null, days: [{ weekday: 1, menu_text: 'Rice', starts_at: '12:00', ends_at: '13:00',
          end_day_offset: 0, space_id: null, operator_person_id: f.borrowerPersonId, start_fold: 'reject', end_fold: 'reject' }],
      });
      const session = await dining.createSession(user, schoolId, {
        ...command(), service_id: service.id, service_expected_revision: 1, label: 'Synthetic dated lunch',
        operator_person_id: f.custodianPersonId, starts_at: f.now,
        ends_at: new Date(Date.parse(f.now) + 3_600_000).toISOString(), menu_text: 'Rice and vegetables',
      });
      const published = await dining.act(user, schoolId, session.id, { ...command(session.revision), action: 'publish' });
      const issue = await dining.reportIssue(user, schoolId, session.id, {
        ...command(published.revision), title: 'Synthetic shortage', note: 'Counter two is out of rice.',
        handler_person_id: f.custodianPersonId,
      });
      const configSpace = await f.topology.createSpace(user, schoolId, {
        campus_id: f.campusId, name: 'Synthetic residential room', code: `OP-${randomUUID().slice(0, 8)}`,
        kind: 'residential_room', capacity: null, is_bookable: false,
      }, resourceLoanRequest(user));
      const roomType = await accommodation.saveRoomType(user, schoolId, {
        ...command(), name: 'Synthetic room type', default_capacity: 1, allocation_mode: 'whole_room',
      });
      const room = await accommodation.saveRoom(user, schoolId, {
        ...command(), space_id: configSpace.id, room_type_id: roomType.id, sleeping_capacity: 1, allocation_mode: 'whole_room',
      });
      const countSessions = () => db.selectFrom('dining_sessions').select(db.fn.countAll().as('count')).where('school_id', '=', schoolId).executeTakeFirst();
      const old = await countSessions();
      expect(project('find_dining_services', await dining.workspace(user, schoolId, { view: 'services' }))).toMatchObject({
        services: [{ id: service.id, name: 'Synthetic canteen' }],
      });
      expect(project('dining_weekly_plans', await dining.plans(user, schoolId, { service_id: service.id }), { service_id: service.id }))
        .toMatchObject({ plans: [{ id: plan.id, state: 'draft' }] });
      expect(project('dining_weekly_plan_details', await dining.plan(user, schoolId, plan.id), { id: plan.id }))
        .toMatchObject({ id: plan.id, days: [{ weekday: 1, menu_text: 'Rice' }] });
      expect(project('dining_service_sessions', await dining.service(user, schoolId, service.id), { id: service.id }))
        .toMatchObject({ sessions: [{ id: session.id, label: 'Synthetic dated lunch' }] });
      const managerDetail = project('dining_dated_service_details', await dining.detail(user, schoolId, session.id), { id: session.id });
      const publicDetail = project('dining_dated_service_details', await dining.detail(f.borrower, schoolId, session.id), { id: session.id });
      expect(managerDetail).toMatchObject({ issues: [{ id: issue.id, title: 'Synthetic shortage' }], count_total: null });
      expect(publicDetail).toMatchObject({ issues: [], count_total: null });
      expect(capability('dining_dated_service_details').historySourceMatches!(managerDetail, publicDetail)).toBe(false);
      expect(project('dining_issue_status', await dining.issueDetail(user, schoolId, issue.id), { id: issue.id }))
        .toMatchObject({ id: issue.id, session_id: session.id, detail: 'Counter two is out of rice.' });
      await expect(dining.issueDetail(f.borrower, schoolId, issue.id)).rejects.toThrow(/private/);
      expect(project('dining_weekly_plans', await dining.plans(f.borrower, schoolId, { service_id: service.id }), { service_id: service.id }))
        .toMatchObject({ plans: [] });
      expect(project('find_accommodation_rooms', await accommodation.workspace(user, schoolId, { view: 'rooms' })))
        .toMatchObject({ rooms: [{ id: room.id, sleeping_capacity: 1 }] });
      expect(project('accommodation_room_details', await accommodation.room(user, schoolId, room.id), { id: room.id }))
        .toMatchObject({ id: room.id, sleeping_capacity: 1, places: { total: 0, listed: [] } });
      const ownRows = await accommodation.workspace(f.borrower, schoolId, { view: 'rooms' });
      expect(() => project('find_accommodation_rooms', ownRows)).toThrow(/authorized Accommodation team/);
      expect(await countSessions()).toEqual(old);
    });
  }, 30_000);
});
