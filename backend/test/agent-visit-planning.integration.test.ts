import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { sql } from 'kysely';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { availableCapabilities, verificationScreen, type AgentScope } from '../src/agent/catalogue.js';
import { AgentGateway, assertLocalScreen } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { ExecutionEnvironmentInterceptor } from '../src/auth/execution-environment.interceptor.js';
import { CsrfGuard, PublicDemoGuard, SessionGuard } from '../src/auth/guards.js';
import { InternalAgentDelegationService } from '../src/auth/internal-agent-delegation.js';
import { liveSessionExecutionEnvironment, unavailableSimulationSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { VisitArrangementsController } from '../src/gate/visit-arrangements.controller.js';
import { VisitArrangementsService } from '../src/gate/visit-arrangements.service.js';
import { PermissionGuard } from '../src/roles/permission.guard.js';
import { RolesService } from '../src/roles/roles.service.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createVisitGuestFixture, visitGuestCommand, visitGuestServices } from './visit-guest-view.test-support.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'visit-planning-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const visitReadNames = ['list_campus_visit_plans', 'read_campus_visit_plan'];
const scopeFor = (user: AuthUser, schoolId: string): AgentScope => ({
  userId: user.id, schoolId, portal: 'principal', studentId: null, permissions: ['gate.manage'],
  timezone: 'UTC', accountRole: 'admin', proFeaturesEnabled: true,
});
const getReads = (scope: AgentScope) => availableCapabilities(scope).filter(item => visitReadNames.includes(item.name));
const call = (name: string, arguments_: Record<string, unknown>): Providers.ModelReply => ({
  text: '', calls: [{ id: name, name, arguments: arguments_ }],
});

describe.skipIf(!isolated)('Assistant visit plans through the ordinary Gate HTTP owner', () => {
  let db: DatabaseService;
  let app: NestFastifyApplication;
  let gateway: AgentGateway;
  let api: AgentController;
  const sessions = new Map<string, ReturnType<typeof authSession>>();

  function authSession(user: AuthUser) {
    const live = liveSessionExecutionEnvironment(user.active_school_id);
    return { user, tokenHash: randomUUID(), csrfToken: randomUUID(), executionEnvironment: live.environment,
      executionEnvironmentView: live.view, publicDemo: false };
  }

  async function requestFor(user: AuthUser, body: unknown = {}) {
    const token = `tc_native_${randomUUID().replaceAll('-', '')}${'s'.repeat(11)}`;
    const session = authSession(user), now = new Date();
    sessions.set(token, session);
    await db.insertInto('auth_sessions').values({ user_id: user.id, token_hash: session.tokenHash, csrf_token: session.csrfToken,
      active_school_id: user.active_school_id, created_at: now, last_seen_at: now,
      expires_at: new Date(now.getTime() + 120_000), ip_hash: null }).execute();
    const request: AuthenticatedRequest = {
      ...resourceLoanRequest(user), sessionHash: session.tokenHash, sessionTransport: 'bearer', sessionExpiresAt: new Date(now.getTime() + 120_000).toISOString(),
      executionEnvironment: session.executionEnvironment, executionEnvironmentView: session.executionEnvironmentView,
      requestId: randomUUID(), protocol: 'https', host: 'visit-plan.example.test', cookies: {}, body,
      headers: { authorization: `Bearer ${token}` },
    };
    return { request, token };
  }

  beforeAll(async () => {
    vi.stubEnv('INVITATION_EMAIL_ENABLED', 'false');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'visit-planning-fixture');
    db = new DatabaseService();
    const roles = new RolesService(db), execution = new ExecutionDataPlaneScope(), delegations = new InternalAgentDelegationService();
    const auth = { resolveSession: (token: string) => Promise.resolve(sessions.get(token) ?? null) };
    // The Vitest transform does not emit constructor metadata for Nest controllers.
    Reflect.defineMetadata('design:paramtypes', [VisitArrangementsService], VisitArrangementsController);
    @Module({ controllers: [VisitArrangementsController], providers: [
      { provide: VisitArrangementsService, useValue: visitGuestServices(db).visits },
      { provide: APP_GUARD, inject: [Reflector], useFactory: (reflection: Reflector) => new SessionGuard(reflection, auth as never, delegations) },
      { provide: APP_GUARD, inject: [Reflector], useFactory: (reflection: Reflector) => new CsrfGuard(reflection) },
      { provide: APP_GUARD, useClass: PublicDemoGuard },
      { provide: APP_GUARD, inject: [Reflector], useFactory: (reflection: Reflector) => new PermissionGuard(reflection, db, roles, execution) },
      { provide: APP_INTERCEPTOR, useFactory: () => new ExecutionEnvironmentInterceptor(execution, { assertEnvironmentReady: vi.fn() } as never) },
    ] }) class VisitPlanFixtureModule {}
    app = await NestFactory.create<NestFastifyApplication>(VisitPlanFixtureModule,
      new FastifyAdapter({ routerOptions: { ignoreTrailingSlash: true } }), { logger: false });
    await app.init();
    gateway = new AgentGateway(app.get(HttpAdapterHost), delegations);
    const memory = new AgentMemoryService(db);
    api = new AgentController(new AgentService(db, roles, classPracticeServices(db).school, gateway, memory), memory);
  });

  afterAll(async () => { await app?.close(); await db?.destroy(); vi.unstubAllEnvs(); });

  it('uses ordinary list and detail routes while retaining only plan data in model input and stored evidence', async () => {
    const f = await createVisitGuestFixture(db, { pending: true });
    await f.run(() => f.visits.movement(f.user, f.schoolId, f.visit.id, { ...visitGuestCommand(1), direction: 'in', observed_count: 19 }));
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', f.user.id).execute();
    const { request } = await requestFor(f.user);
    const path = `/api/v1/gate/schools/${f.schoolId}/visit-arrangements/${f.visit.id}/`;
    const native = await app.inject({ method: 'GET', url: path, headers: request.headers as Record<string, string> });
    expect(native.statusCode).toBe(200);
    expect(native.json()).toMatchObject({ visit: { guest_name: f.input.guest_name, title: f.input.title,
      contact: { id: f.contact.id }, last_movement: { observed_count: 19 } }, history: expect.any(Array) });

    complete.mockReset().mockResolvedValueOnce(call('list_campus_visit_plans', {}))
      .mockResolvedValueOnce(call('read_campus_visit_plan', { id: f.visit.id }))
      .mockResolvedValueOnce({ text: 'The saved visit plan is for 12 people.', calls: [] });
    const { id: thread } = await api.create({ ...request, body: { portal: 'principal' } });
    const { run_id } = await api.send({ ...request, body: {
      question: 'List our upcoming campus visits and read the first visit plan.', client_id: randomUUID(),
    } }, thread);
    await vi.waitFor(async () => {
      const run = (await api.detail(request, thread)).runs.find(item => item.id === run_id);
      expect(run?.status, run?.answer ?? '').toBe('completed');
      expect(run?.evidence?.map(source => source.href)).toEqual(['/areas/in-out/visits', `/areas/in-out/visits?visit=${f.visit.id}`]);
    }, { timeout: 8000 });

    const steps = (await sql<{ capability: string; result: unknown }>`SELECT capability,result FROM agent_tool_steps WHERE run_id=${run_id}::uuid`.execute(db)).rows;
    const safeVisit = { id: f.visit.id, planned_starts_at: f.input.starts_at, planned_ends_at: f.input.ends_at,
      plan_status: 'confirmed', planned_party_size: 12,
      planned_destination: { label: f.visit.place.label, campus_label: f.visit.place.campus_label } };
    expect(steps).toEqual(expect.arrayContaining([
      { capability: 'list_campus_visit_plans', result: { timezone: 'UTC', visits: [safeVisit],
        pagination: { page: 1, page_size: 10, total: 1, total_pages: 1 } } },
      { capability: 'read_campus_visit_plan', result: { timezone: 'UTC', visit: safeVisit } },
    ]));
    for (const hidden of [f.input.guest_name, f.input.title, f.contact.id, 'last_movement', 'observed_count', 'history_has_more']) {
      expect(JSON.stringify(complete.mock.calls)).not.toContain(hidden);
    }
    expect((await sql`SELECT id FROM agent_actions WHERE run_id=${run_id}::uuid`.execute(db)).rows).toEqual([]);
    expect(await db.selectFrom('gate_visit_arrangements').select('revision').where('id', '=', f.visit.id).executeTakeFirst()).toEqual({ revision: 2 });
  }, 30_000);

  it('denies unrelated role, foreign record and changed campus or world and validates exact source projections', async () => {
    const f = await createVisitGuestFixture(db, { pending: true }), foreign = await createVisitGuestFixture(db, { pending: true });
    const scope = scopeFor(f.user, f.schoolId), [list, detail] = getReads(scope);
    expect(getReads({ ...scope, portal: 'parent', studentId: randomUUID() })).toEqual([]);
    expect(getReads({ ...scope, portal: 'teacher', institutionPermissions: [] })).toEqual([]);
    expect(getReads({ ...scope, portal: 'teacher', institutionPermissions: ['gate.manage'] })).toHaveLength(2);
    expect(() => list!.request!({ search: 'guess a guest', school_id: foreign.schoolId }, scope)).toThrow();
    expect(() => list!.request!({ page: '1' }, scope)).toThrow();
    expect(assertLocalScreen(verificationScreen(list!, { view: 'cancelled', page: 2 }, scope))).toBe('/areas/in-out/visits?view=cancelled&page=2');
    const { request, token } = await requestFor(f.user), borrower = await requestFor(f.borrower);
    const credentials = { actorId: scope.userId, nativeToken: token, requestId: request.requestId, executionNamespace: `live:${f.schoolId}` };
    const borrowerCredentials = { ...credentials, actorId: f.borrower.id, nativeToken: borrower.token };
    await expect(gateway.dispatch(list!, {}, { ...scope, userId: f.borrower.id }, borrowerCredentials)).rejects.toMatchObject({ appStatus: 403 });
    await expect(gateway.dispatch(detail!, { id: foreign.visit.id }, scope, credentials)).rejects.toMatchObject({ appStatus: 404 });
    const raw = await gateway.dispatch(detail!, { id: f.visit.id }, scope, credentials);
    expect(() => detail!.sourceProjection!(raw, { id: foreign.visit.id }, scope)).toThrow(/different visit/);
    const firstPage = await gateway.dispatch(list!, {}, scope, credentials);
    expect(() => list!.sourceProjection!(firstPage, { page: 2 }, scope)).toThrow(/different or inconsistent page/);
    await expect(gateway.dispatch(list!, {}, scope, { ...credentials, executionNamespace: `scenario:${randomUUID()}:run:${randomUUID()}` }))
      .rejects.toThrow(/session does not match/);
    const scenarioId = randomUUID(), runId = randomUUID();
    const selected = unavailableSimulationSessionExecutionEnvironment({ school_id: f.schoolId, scenario_id: scenarioId, run_id: runId,
      namespace_id: `scenario:${scenarioId}:run:${runId}`, expires_at: '2099-01-01T00:00:00Z' }, 'authorization_lost');
    const owner = vi.spyOn(app.get(VisitArrangementsService), 'detail');
    try {
      sessions.set(token, { ...authSession(f.user), executionEnvironment: selected.environment, executionEnvironmentView: selected.view });
      await expect(gateway.dispatch(detail!, { id: f.visit.id }, scope, credentials)).rejects.toMatchObject({ appStatus: 410 });
      expect(owner).not.toHaveBeenCalled();
    } finally { owner.mockRestore(); }
    sessions.set(token, authSession({ ...f.user, active_school_id: foreign.schoolId }));
    await expect(gateway.dispatch(detail!, { id: f.visit.id }, scope, credentials)).rejects.toMatchObject({ appStatus: 409 });
  }, 30_000);
});
