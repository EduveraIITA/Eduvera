import 'reflect-metadata';
import { ForbiddenException, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { sql } from 'kysely';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { AgentGateway, stableHash } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import { ExecutionEnvironmentInterceptor } from '../src/auth/execution-environment.interceptor.js';
import { SessionGuard } from '../src/auth/guards.js';
import { InternalAgentDelegationService } from '../src/auth/internal-agent-delegation.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ExecutionDataPlaneRegistry, ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { RolesService } from '../src/roles/roles.service.js';
import { principalHomeSummaryContract, principalHomeSummarySchema } from '../src/school/principal-home-summary.js';
import { SchoolController } from '../src/school/school.controller.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { SchoolService } from '../src/school/school.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'principal-overview-fixture', complete }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)('Assistant principal overview through the passive native owner', () => {
  let db: DatabaseService;
  let app: NestFastifyApplication | undefined;
  let agent: AgentService | undefined;

  beforeAll(() => {
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'principal-overview-fixture');
    db = new DatabaseService();
  });

  afterAll(async () => {
    agent?.onModuleDestroy();
    await app?.close();
    await db?.destroy();
    vi.unstubAllEnvs();
  });

  it('delivers the verified result, retains its exact date, and withholds incompatible or inaccessible evidence', async () => {
    const f = await createClassPracticeFixture(db);
    const date = new Date(Date.parse(f.date) - 86400000).toISOString().slice(0, 10);
    const weekday = new Date(date).getUTCDay() || 7;
    await db.insertInto('timetable_slots').values({ class_section_id: f.classId, term_id: f.termId,
      subject_id: null, weekday, period_number: 1, starts_at: '09:00:00', ends_at: '10:00:00', title: 'Synthetic algebra fixture',
      space_id: null, teacher_user_id: null, updated_by: f.owner.id, updated_at: new Date() }).execute();
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', f.owner.id).execute();
    const footprint = async () => (await sql`SELECT
      (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.id) FROM attendance_registers row WHERE school_id=${f.schoolId}::uuid) AS daily_registers,
      (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.id) FROM attendance_session_registers row WHERE school_id=${f.schoolId}::uuid) AS session_registers,
      (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.id) FROM activity_attendance_registers row WHERE school_id=${f.schoolId}::uuid) AS activity_registers,
      (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.id) FROM schedule_activity_occurrences row WHERE school_id=${f.schoolId}::uuid) AS activities,
      (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.id) FROM campus_model_schedule_occurrences row WHERE school_id=${f.schoolId}::uuid) AS schedule
    `.execute(db)).rows[0];
    const before = await footprint();
    const live = liveSessionExecutionEnvironment(f.schoolId);
    const sessionFor = (user: AuthUser) => ({ user, tokenHash: randomUUID(), csrfToken: randomUUID(),
      executionEnvironment: live.environment, executionEnvironmentView: live.view, publicDemo: false });
    const ownerSession = sessionFor(f.owner), teacherSession = sessionFor(f.teacher);
    const tokens = new Map([ownerSession, teacherSession].map(session => [`tc_native_${randomUUID().replaceAll('-', '')}${'s'.repeat(11)}`, session]));
    const auth = { resolveSession: (token: string) => Promise.resolve(tokens.get(token) ?? null) };
    const now = new Date(), expires = new Date(now.getTime() + 120_000);
    await db.insertInto('auth_sessions').values([ownerSession, teacherSession].map(session => ({ user_id: session.user.id,
      token_hash: session.tokenHash, csrf_token: session.csrfToken, active_school_id: f.schoolId, created_at: now,
      last_seen_at: now, expires_at: expires, ip_hash: null }))).execute();
    const requestFor = (session: typeof ownerSession, body: unknown = {}): AuthenticatedRequest => ({
      authUser: session.user, body, ip: '127.0.0.1', requestId: randomUUID(), protocol: 'https', host: 'overview.example.test',
      cookies: {}, headers: { authorization: `Bearer ${[...tokens].find(([, value]) => value === session)![0]}` },
      sessionHash: session.tokenHash, sessionTransport: 'bearer', sessionExpiresAt: expires.toISOString(),
      executionEnvironment: live.environment, executionEnvironmentView: live.view,
    }) as AuthenticatedRequest;
    const roles = new RolesService(db), execution = new ExecutionDataPlaneScope(), delegations = new InternalAgentDelegationService();
    Reflect.defineMetadata('design:paramtypes', [SchoolService, SchoolEventService], SchoolController);
    @Module({ controllers: [SchoolController], providers: [
      { provide: SchoolService, useValue: f.school }, { provide: SchoolEventService, useValue: f.events },
      { provide: APP_GUARD, inject: [Reflector], useFactory: (reflection: Reflector) => new SessionGuard(reflection, auth as never, delegations) },
      { provide: APP_INTERCEPTOR, useFactory: () => new ExecutionEnvironmentInterceptor(execution, new ExecutionDataPlaneRegistry()) },
    ] }) class PrincipalOverviewFixtureModule {}
    app = await NestFactory.create<NestFastifyApplication>(PrincipalOverviewFixtureModule,
      new FastifyAdapter({ routerOptions: { ignoreTrailingSlash: true } }), { logger: false });
    await app.init();
    const gateway = new AgentGateway(app.get(HttpAdapterHost), delegations);
    const memory = new AgentMemoryService(db);
    agent = new AgentService(db, roles, f.school, gateway, memory);
    const api = new AgentController(agent, memory);
    const url = `/api/v1/screens/principal/home/?date=${date}`;
    const full = await app.inject({ method:'GET', url, headers: requestFor(ownerSession).headers as Record<string,string> });
    expect(full.statusCode).toBe(200);
    expect(full.json()).toMatchObject({ principal: { id: f.owner.id }, classes: [{ id: f.classId }], exceptions: [], home_actions: expect.any(Array) });
    const owning = vi.spyOn(f.school, 'principalHomeSummary');
    const manual = vi.spyOn(f.school, 'principalHomeScreen');
    const projected = await app.inject({ method:'GET', url: `${url}&projection_only=1`, headers: requestFor(ownerSession).headers as Record<string,string> });
    expect(projected.statusCode).toBe(200);
    expect(principalHomeSummarySchema.parse(projected.json())).toMatchObject({ contract: principalHomeSummaryContract,
      school_id: f.schoolId, date, attendance: { students: 2, marked: 0, classes_total: 1 },
      timetable: { scheduled_slots: 1, unassigned_class_slots: 1 } });
    const denied = await app.inject({ method:'GET', url: `${url}&projection_only=1`, headers: requestFor(teacherSession).headers as Record<string,string> });
    expect(denied.statusCode).toBe(403);
    await expect(api.create(requestFor(teacherSession, { portal: 'principal' }))).rejects.toThrow();

    const answer = 'One class has attendance due, and one timetable slot is unassigned.';
    complete.mockResolvedValueOnce({ text:'', calls:[{ id:'discover', name:'find_tools', arguments:{ query:'principal overview' } }] })
      .mockResolvedValueOnce({ text:'', calls:[{ id:'overview', name:'principal_overview', arguments:{ date } }] })
      .mockResolvedValueOnce({ text: answer, calls: [] });
    const { id: thread } = await api.create(requestFor(ownerSession, { portal:'principal' }));
    const { run_id: run } = await api.send(requestFor(ownerSession, { question:'Give me the campus attendance and timetable overview.', client_id:randomUUID() }), thread);
    const detail = async () => (await api.detail(requestFor(ownerSession), thread)).runs.find(item => item.id === run);
    await vi.waitFor(async () => expect((await api.runLifecycle(requestFor(ownerSession), thread, run)).phase).toBe('settled'), { timeout:8_000 });
    const source = complete.mock.calls[2]?.[0].find(item => item.role === 'tool' && item.name === 'principal_overview');
    expect(source).toBeDefined();
    const retained: unknown = JSON.parse(source!.content);
    expect(retained).toMatchObject({ data: projected.json() });
    expect(await detail()).toMatchObject({ status:'completed', answer, evidence: [{ capability:'principal_overview' }] });
    expect((await api.runEvents(requestFor(ownerSession), thread, run)).events)
      .toContainEqual(expect.objectContaining({ type:'TEXT_MESSAGE_CONTENT', delta:answer }));
    await expect(api.runEvents(requestFor(teacherSession), thread, run)).rejects.toThrow();

    // A completed read made with the omitted date must verify the date that the owner actually returned.
    await sql`UPDATE agent_tool_steps SET input='{}'::jsonb WHERE run_id=${run}::uuid AND capability='principal_overview'`.execute(db);
    owning.mockClear();
    expect(await detail()).toMatchObject({ status:'completed', answer });
    expect(owning).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id:f.owner.id }), date);

    owning.mockRejectedValueOnce(new ForbiddenException('Fixture source access changed.'));
    expect(await detail()).toMatchObject({ progress:'Access changed', evidence:[] });
    owning.mockRejectedValueOnce(new ForbiddenException('Fixture source access changed.'));
    expect(JSON.stringify((await api.runEvents(requestFor(ownerSession), thread, run)).events)).not.toContain(answer);

    const legacy = JSON.stringify(full.json());
    await sql`UPDATE agent_tool_steps SET result=${legacy}::jsonb,snapshot_hash=${stableHash(full.json())}
      WHERE run_id=${run}::uuid AND capability='principal_overview'`.execute(db);
    owning.mockClear();
    expect(await detail()).toMatchObject({ progress:'Source verification unsupported', evidence:[] });
    expect(JSON.stringify((await api.runEvents(requestFor(ownerSession), thread, run)).events)).not.toContain(answer);
    expect(owning).not.toHaveBeenCalled();
    expect(manual).not.toHaveBeenCalled();
    expect((await sql<{answer: string}>`SELECT answer FROM agent_runs WHERE id=${run}::uuid`.execute(db)).rows[0]).toEqual({ answer });
    expect((await sql`SELECT id FROM agent_actions WHERE run_id=${run}::uuid`.execute(db)).rows).toHaveLength(0);
    expect(await footprint()).toEqual(before);
  }, 30_000);
});
