import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as Providers from '../src/agent/providers.js';
import type { ActivityAttendanceService } from '../src/attendance/activity-attendance.service.js';
import { liveSessionExecutionEnvironment, simulationSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ScopedExecutionClock, SystemWallClock } from '../src/database/execution-clock.runtime.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { RolesService } from '../src/roles/roles.service.js';
import type { ActivityPlanningService } from '../src/schedule-planning/activity-planning.service.js';
import { ActivityWorkspaceProjection } from '../src/workspace/activity-workspace.projection.js';
import { WorkspaceRepository } from '../src/workspace/workspace.repository.js';
import { WorkspaceService } from '../src/workspace/workspace.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const { complete } = vi.hoisted(() => ({ complete: vi.fn<Providers.AgentModel['complete']>() }));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof Providers>(),
  createAgentModel: () => ({ provider: 'ollama', model: 'navigation-fixture', complete }),
  modelAvailability: () => Promise.resolve({ provider: 'ollama', model: 'navigation-fixture', ready: true, local: true }),
}));

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const navigationHeaders = { 'x-thatcampus-assistant-navigation': '1' };
const navigationContext = { version: '1' };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function navigationCall(name: 'find_workspace_screens' | 'present_workspace_screens' | 'open_workspace_screen', args: Record<string, unknown>): Providers.ModelReply {
  return { text: '', calls: [{ id: name, name, arguments: args }] };
}

function foundScreen(messages: Providers.ModelMessage[], label: RegExp) {
  const result = messages.findLast(message => message.role === 'tool' && message.name === 'find_workspace_screens');
  expect(result).toBeDefined();
  expect(result!.content).not.toMatch(/"href"|projection_only|\/areas\/|\/more\//);
  const { screens } = JSON.parse(result!.content) as { screens: { key: string; label: string }[] };
  const screen = screens.find(item => label.test(item.label));
  expect(screen).toBeDefined();
  return screen!;
}

describe.skipIf(!isolated)('Assistant workspace navigation', () => {
  let db: DatabaseService;
  const agents: AgentService[] = [];

  beforeAll(() => {
    db = new DatabaseService();
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_PROVIDER', 'ollama');
    vi.stubEnv('AGENT_MODEL', 'navigation-fixture');
  });
  beforeEach(() => {
    complete.mockReset();
    complete.mockResolvedValue({ text: 'I can help you find the right page.', calls: [] });
  });
  afterEach(() => {
    for (const agent of agents.splice(0)) agent.onModuleDestroy();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.destroy();
  });

  async function fixture(portal: 'principal' | 'student' = 'principal', includeActivityProjection = false) {
    const data = await createClassPracticeFixture(db);
    const actor: AuthUser = portal === 'principal' ? data.owner : data.learner.actor;
    const live = liveSessionExecutionEnvironment(data.schoolId);
    const environmentScope = new ExecutionDataPlaneScope();
    const ensureOccurrences = vi.fn<ActivityPlanningService['ensureOccurrences']>().mockResolvedValue([]);
    const projectOccurrences = vi.fn<ActivityPlanningService['projectOccurrences']>().mockResolvedValue([]);
    const activities = includeActivityProjection ? new ActivityWorkspaceProjection(db,
      { ensureOccurrences, projectOccurrences } as unknown as ActivityPlanningService,
      { pendingActivityReviews: vi.fn().mockResolvedValue([]), pendingActivityRecording: vi.fn().mockResolvedValue([]) } as unknown as ActivityAttendanceService, data.core) : undefined;
    const workspace = new WorkspaceService(
      new WorkspaceRepository(db, new ResponsibilityProjectionService(data.core, environmentScope)),
      new ScopedExecutionClock(environmentScope, new SystemWallClock()),
      undefined, undefined, activities,
    );
    const now = new Date();
    const sessions = [randomUUID(), randomUUID()];
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
    await db.insertInto('auth_sessions').values(sessions.map(token_hash => ({
      token_hash, user_id: actor.id, active_school_id: data.schoolId, csrf_token: randomUUID(), created_at: now,
      last_seen_at: now, expires_at: new Date(now.getTime() + 300_000), ip_hash: null,
    }))).execute();
    const request = (body: unknown = {}, options: { headers?: Record<string, string>; otherSession?: boolean } = {}): AuthenticatedRequest => ({
      authUser: actor, body, requestId: randomUUID(), ip: '127.0.0.1', cookies: {}, headers: options.headers ?? {},
      sessionHash: sessions[options.otherSession ? 1 : 0]!,
      executionEnvironment: live.environment, executionEnvironmentView: live.view,
    }) as AuthenticatedRequest;
    const dispatch = vi.fn<AgentGateway['dispatch']>();
    const memory = new AgentMemoryService(db);
    const newController = () => {
      const agent = new AgentService(db, new RolesService(db), data.school, { dispatch } as unknown as AgentGateway, memory, undefined, workspace);
      agents.push(agent);
      return new AgentController(agent, memory);
    };
    const controller = newController();
    const { id: thread } = await controller.create(request({ portal }));
    const send = (question: string, clientId = randomUUID()) => controller.send(request({ question, client_id: clientId,
      workspace_context: navigationContext }, { headers: navigationHeaders }), thread);
    const detail = async (runId: string, options: { headers?: Record<string, string>; otherSession?: boolean } = { headers: navigationHeaders }) =>
      (await controller.detail(request({}, options), thread)).runs.find(run => run.id === runId);
    const manifest = () => workspace.manifest(actor, live.environment, live.view);
    return { data, actor, live, workspace, request, controller, newController, thread, dispatch, send, detail, manifest,
      ensureOccurrences, projectOccurrences };
  }

  async function runRecord(runId: string) {
    return (await sql<{ status: string; answer: string }>`SELECT status,answer FROM agent_runs WHERE id=${runId}::uuid`.execute(db)).rows[0]!;
  }

  async function expectNoDomainDispatch(f: Awaited<ReturnType<typeof fixture>>, runId: string) {
    expect(f.dispatch).not.toHaveBeenCalled();
    const effects = await sql`SELECT id FROM agent_actions WHERE run_id=${runId}::uuid`.execute(db);
    expect(effects.rows).toHaveLength(0);
  }

  async function completed(f: Awaited<ReturnType<typeof fixture>>, runId: string) {
    return vi.waitFor(async () => {
      const detail = await f.detail(runId);
      expect(detail?.status).toBe('completed');
      return detail!;
    }, { timeout: 5_000 });
  }

  it('resolves an explicit request through the real workspace and binds it to the originating run', async () => {
    const f = await fixture();
    const clientId = randomUUID();
    expect(await f.controller.status(f.request({}, { headers: navigationHeaders }), { portal: 'principal' }))
      .toMatchObject({ navigation_protocol: '1' });
    const { run_id: runId } = await f.send('Open Virtual Campus.', clientId);
    const result = await completed(f, runId);
    expect(result).toMatchObject({ action: null, navigation: {
      version: '1', run_id: runId, thread_id: f.thread, client_id: clientId, mode: 'open',
      destinations: [{ key: expect.any(String), label: expect.stringMatching(/virtual campus/i), href: '/more/virtual-campus?projection_only=1' }],
    } });
    expect(await f.send('Open Virtual Campus.', clientId)).toEqual({ run_id: runId });
    expect(await f.detail(runId, {})).not.toHaveProperty('navigation');
    expect(await f.detail(runId, { headers: navigationHeaders, otherSession: true })).not.toHaveProperty('navigation');
    expect(complete).not.toHaveBeenCalled();
    await expectNoDomainDispatch(f, runId);
  });

  it('projects activity occurrences for navigation without materializing any', async () => {
    const f = await fixture('principal', true);
    await f.manifest();
    expect(f.ensureOccurrences).toHaveBeenCalledTimes(1);
    expect(f.projectOccurrences).not.toHaveBeenCalled();
    f.ensureOccurrences.mockClear();

    const workspace = vi.spyOn(f.workspace, 'manifest');
    try {
      const { run_id: runId } = await f.send('Open Virtual Campus.');
      expect(await completed(f, runId)).toHaveProperty('navigation');
      expect(f.projectOccurrences).toHaveBeenCalled();
      expect(f.ensureOccurrences).not.toHaveBeenCalled();
      expect(workspace.mock.calls.every(([, , , options]) => options?.navigationOnly === true)).toBe(true);
      await expectNoDomainDispatch(f, runId);
    } finally {
      workspace.mockRestore();
    }
  });

  it('gives ordinary Chat only a verified screen label', async () => {
    const f = await fixture();
    const screenKey = '/more/virtual-campus';
    const { run_id: runId } = await f.controller.send(f.request({
      question: 'Which workspace am I looking at?', client_id: randomUUID(),
      workspace_context: { version: '1', screen_key: screenKey },
    }, { headers: navigationHeaders }), f.thread);
    expect(await completed(f, runId)).not.toHaveProperty('navigation');
    expect(complete).toHaveBeenCalledTimes(1);
    const prompt = complete.mock.calls[0]![0].map(message => message.content).join('\n');
    expect(prompt).toMatch(/virtual campus/i);
    expect(prompt).not.toContain(screenKey);
    await expectNoDomainDispatch(f, runId);
  });

  it('answers and opens a permission-filtered workspace on a natural navigation request', async () => {
    const f = await fixture();
    const question = 'Could you pull up the campus map while you walk me through it?';
    const answer = 'Virtual Campus shows the layout and places campus members are allowed to explore.';
    complete.mockImplementationOnce((messages, tools) => {
      expect(messages.at(-1)?.content).toBe(question);
      expect(tools.map(item => item.name)).toContain('find_workspace_screens');
      return Promise.resolve(navigationCall('find_workspace_screens', { query: 'Virtual Campus' }));
    }).mockImplementationOnce(messages => {
      const screen = foundScreen(messages, /^Virtual Campus$/i);
      return Promise.resolve(navigationCall('open_workspace_screen', { key: screen.key, user_request: question }));
    }).mockResolvedValueOnce({ text: answer, calls: [] });

    const clientId = randomUUID();
    const { run_id: runId } = await f.send(question, clientId);
    expect(await completed(f, runId)).toMatchObject({ answer, action: null, navigation: {
      run_id: runId, client_id: clientId, thread_id: f.thread, mode: 'open',
      destinations: [{ href: '/more/virtual-campus?projection_only=1' }],
    } });
    expect(complete).toHaveBeenCalledTimes(3);
    expect(await f.detail(runId, { headers: navigationHeaders, otherSession: true })).not.toHaveProperty('navigation');
    await expectNoDomainDispatch(f, runId);
  });

  it('resolves a follow-up referring to an earlier explanation in the same conversation', async () => {
    const f = await fixture();
    const initialQuestion = 'Which parts of the app show campus places and important dates?';
    const initialAnswer = 'The first is Virtual Campus. The second is Calendar, where important dates appear.';
    complete.mockResolvedValueOnce({ text: initialAnswer, calls: [] });
    const first = await f.send(initialQuestion);
    expect(await completed(f, first.run_id)).toMatchObject({ answer: initialAnswer });

    const question = 'Could we look at the second one? I’d like to see it while you explain.';
    const answer = 'Calendar collects important dates and changes for your current campus.';
    complete.mockImplementationOnce(messages => {
      expect(messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: initialQuestion }),
        expect.objectContaining({ role: 'assistant', content: expect.stringContaining(initialAnswer) }),
      ]));
      expect(messages.at(-1)?.content).toBe(question);
      return Promise.resolve(navigationCall('find_workspace_screens', { query: 'Calendar' }));
    }).mockImplementationOnce(messages => {
      const screen = foundScreen(messages, /^Calendar$/i);
      return Promise.resolve(navigationCall('open_workspace_screen', { key: screen.key, user_request: 'Could we look at the second one?' }));
    }).mockResolvedValueOnce({ text: answer, calls: [] });
    const next = await f.send(question);
    expect(await completed(f, next.run_id)).toMatchObject({ answer, navigation: { mode: 'open', destinations: [
      expect.objectContaining({ href: expect.stringMatching(/^\/areas\/calendar\?/) }),
    ] } });
    expect(await f.detail(first.run_id)).not.toHaveProperty('navigation');
    await expectNoDomainDispatch(f, next.run_id);
  });

  it('can include a user-selected screen link in an explanation without moving the app', async () => {
    const f = await fixture();
    const answer = 'The campus map can help you find buildings and shared spaces.';
    complete.mockResolvedValueOnce(navigationCall('find_workspace_screens', { query: 'Virtual Campus' }))
      .mockImplementationOnce(messages => {
        const screen = foundScreen(messages, /^Virtual Campus$/i);
        return Promise.resolve(navigationCall('present_workspace_screens', { keys: [screen.key] }));
      }).mockResolvedValueOnce({ text: answer, calls: [] });
    const { run_id: runId } = await f.send('How does the campus map help? You can give me a link.');
    expect(await completed(f, runId)).toMatchObject({ answer, navigation: { mode: 'choices', destinations: [
      expect.objectContaining({ href: '/more/virtual-campus?projection_only=1' }),
    ] } });
    await expectNoDomainDispatch(f, runId);
  });

  it('does not automatically navigate using a user request the model fabricated', async () => {
    const f = await fixture();
    const question = 'What is the campus map useful for?';
    const answer = 'It helps you orient yourself and locate campus places.';
    complete.mockResolvedValueOnce(navigationCall('find_workspace_screens', { query: 'Virtual Campus' }))
      .mockImplementationOnce(messages => {
        const screen = foundScreen(messages, /^Virtual Campus$/i);
        return Promise.resolve(navigationCall('open_workspace_screen', { key: screen.key, user_request: 'Open Virtual Campus.' }));
      }).mockResolvedValueOnce({ text: answer, calls: [] });
    const { run_id: runId } = await f.send(question);
    const result = await completed(f, runId);
    expect(result.answer).toBe(answer);
    expect(result.navigation?.mode).not.toBe('open');
    await expectNoDomainDispatch(f, runId);
  });

  it('keeps private record titles out of model search, including aliases sharing a menu route', async () => {
    const f = await fixture();
    const manifest = await f.manifest();
    const privateTitle = 'Private fixture support agreement';
    const spy = vi.spyOn(f.workspace, 'manifest').mockResolvedValue({
      ...manifest, today: { ...manifest.today, next: [
        ...manifest.today.next,
        { id: randomUUID(), title: privateTitle, href: '/work' },
        { id: randomUUID(), title: `${privateTitle} detail`, href: `/areas/messages/conversations?conversation=${randomUUID()}` },
      ] },
    });
    try {
      complete.mockResolvedValueOnce(navigationCall('find_workspace_screens', { query: privateTitle }))
        .mockImplementationOnce(messages => {
          const result = messages.findLast(message => message.role === 'tool' && message.name === 'find_workspace_screens');
          expect(result).toBeDefined();
          expect(result!.content).not.toContain(privateTitle);
          expect(JSON.parse(result!.content)).toMatchObject({ screens: [] });
          return Promise.resolve({ text: 'I can help find a workspace if you name its screen.', calls: [] });
        });
      const { run_id: runId } = await f.send('Where should I look for something that was assigned to me?');
      expect(await completed(f, runId)).not.toHaveProperty('navigation');
      await expectNoDomainDispatch(f, runId);
    } finally { spy.mockRestore(); }
  });

  it('cannot create an app destination from a model-supplied key that was never offered', async () => {
    const f = await fixture();
    const question = 'Could you pull up the campus map and describe it?';
    complete.mockResolvedValueOnce(navigationCall('find_workspace_screens', { query: 'Virtual Campus' }))
      .mockImplementationOnce(messages => {
        const screen = foundScreen(messages, /^Virtual Campus$/i);
        const forgedKey = 'nav_ffffffffffffffffffff';
        expect(screen.key).not.toBe(forgedKey);
        return Promise.resolve(navigationCall('open_workspace_screen', { key: forgedKey, user_request: question }));
      }).mockResolvedValueOnce({ text: 'I can describe the map.', calls: [] });
    const { run_id: runId } = await f.send(question);
    expect(await completed(f, runId)).not.toHaveProperty('navigation');
    await expectNoDomainDispatch(f, runId);
  });

  it('does not publish a model-staged destination after another worker stops the run', async () => {
    const f = await fixture();
    const question = 'Could you pull up the campus map as an example?';
    const release = deferred();
    const finalTurn = deferred();
    complete.mockResolvedValueOnce(navigationCall('find_workspace_screens', { query: 'Virtual Campus' }))
      .mockImplementationOnce(messages => {
        const screen = foundScreen(messages, /^Virtual Campus$/i);
        return Promise.resolve(navigationCall('open_workspace_screen', { key: screen.key, user_request: question }));
      }).mockImplementationOnce(async () => {
        finalTurn.resolve();
        await release.promise;
        return { text: 'Here is where you can find campus places.', calls: [] };
      });
    try {
      const { run_id: runId } = await f.send(question);
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(3));
      await finalTurn.promise;
      expect(await f.newController().cancel(f.request(), f.thread, runId)).toMatchObject({ cancelled: true });
      release.resolve();
      await vi.waitFor(async () => {
        expect((await runRecord(runId)).status).toBe('cancelled');
        expect(await f.detail(runId)).not.toHaveProperty('navigation');
      });
      expect((await sql`SELECT id FROM agent_tool_steps WHERE run_id=${runId}::uuid AND capability='assistant_screen_navigation'`.execute(db)).rows).toHaveLength(0);
      await expectNoDomainDispatch(f, runId);
    } finally { release.resolve(); }
  });

  it('refuses arbitrary screen data before the model runs', async () => {
    const f = await fixture();
    const body = {
      question: 'What is on this page?', client_id: randomUUID(),
      workspace_context: {
        version: '1', screen_key: '/more/virtual-campus?notes=confidential',
        visible_fields: ['Private draft'],
      },
    };
    await expect(f.controller.send(f.request(body, { headers: navigationHeaders }), f.thread)).rejects.toThrow();
    expect(complete).not.toHaveBeenCalled();
    expect((await sql`SELECT id FROM agent_runs WHERE thread_id=${f.thread}::uuid`.execute(db)).rows).toHaveLength(0);
  });

  it('does not disclose an unlisted campus-management destination to a learner', async () => {
    const f = await fixture('student');
    const manifest = await f.manifest();
    expect(manifest.more.groups.flatMap(group => group.items).some(item => item.href === '/more/verification')).toBe(false);
    const { run_id: runId } = await f.send('Open Organization verification.');
    const result = await completed(f, runId);
    expect(result).not.toHaveProperty('navigation');
    expect(result.answer).not.toContain('/more/verification');
    expect(result.action).toBeNull();
    await expectNoDomainDispatch(f, runId);
  });

  it('returns authorized choices when two destinations share the requested label', async () => {
    const f = await fixture();
    const manifest = await f.manifest();
    const paths = ['/more/account', '/more/virtual-campus'];
    const items = manifest.more.groups.flatMap(group => group.items).filter(item => paths.includes(item.href));
    expect(items.map(item => item.href).sort()).toEqual(paths);
    const spy = vi.spyOn(f.workspace, 'manifest').mockResolvedValue({
      ...manifest, more: { ...manifest.more, groups: manifest.more.groups.map(group => ({
        ...group, items: group.items.map(item => paths.includes(item.href) ? { ...item, label: 'Campus destination' } : item),
      })) },
    });
    try {
      const { run_id: runId } = await f.send('Open Campus destination.');
      expect(await completed(f, runId)).toMatchObject({ navigation: { mode: 'choices', destinations: expect.arrayContaining(
        paths.map(href => expect.objectContaining({ href: `${href}?projection_only=1` })),
      ) } });
      expect(complete).not.toHaveBeenCalled();
      await expectNoDomainDispatch(f, runId);
    } finally {
      spy.mockRestore();
    }
  });

  it('leaves ordinary questions to Chat and offers a choice for explicit app directions', async () => {
    const f = await fixture();
    const { run_id: exam } = await f.send('Where is my exam?');
    expect(await completed(f, exam)).not.toHaveProperty('navigation');
    expect(complete).toHaveBeenCalledTimes(1);
    const { run_id: runId } = await f.send('Where in the app is Calendar?');
    expect(await completed(f, runId)).toMatchObject({ navigation: { mode: 'choices', destinations: [
      expect.objectContaining({ href: expect.stringMatching(/^\/areas\/calendar(?:\?|$)/u) }),
    ] } });
    expect(complete).toHaveBeenCalledTimes(1);
    await expectNoDomainDispatch(f, runId);
  });

  it('withdraws a settled destination when it disappears from the current workspace', async () => {
    const f = await fixture();
    const { run_id: runId } = await f.send('Open Organization verification.');
    expect(await completed(f, runId)).toMatchObject({ navigation: { mode: 'open', destinations: [
      expect.objectContaining({ href: '/more/verification?projection_only=1' }),
    ] } });
    const manifest = await f.manifest();
    const withoutVerification = <T extends { href: string }>(items: readonly T[]) =>
      items.filter(item => item.href !== '/more/verification');
    const spy = vi.spyOn(f.workspace, 'manifest').mockResolvedValue({
      ...manifest, more: { ...manifest.more, other: withoutVerification(manifest.more.other), groups: manifest.more.groups.map(group => ({
        ...group, items: withoutVerification(group.items),
      })) },
    });
    try {
      expect(await f.detail(runId)).not.toHaveProperty('navigation');
      await expectNoDomainDispatch(f, runId);
    } finally {
      spy.mockRestore();
    }
  });

  it('withholds old navigation when a new run takes its place', async () => {
    const f = await fixture();
    const { run_id: earlier } = await f.send('Open Virtual Campus.');
    expect(await completed(f, earlier)).toHaveProperty('navigation');
    const { run_id: later } = await f.send('Which questions can I ask you?');
    await completed(f, later);
    expect(await f.detail(earlier)).not.toHaveProperty('navigation');
    await expectNoDomainDispatch(f, earlier);
  });

  it('keeps legacy chat usable without navigating or negotiating screen context', async () => {
    const f = await fixture();
    const spy = vi.spyOn(f.workspace, 'manifest');
    try {
      expect(await f.controller.status(f.request(), { portal: 'principal' })).not.toHaveProperty('navigation_protocol');
      const { run_id: runId } = await f.controller.send(f.request({ question: 'Open Virtual Campus.', client_id: randomUUID() }), f.thread);
      await completed(f, runId);
      expect(await f.detail(runId)).not.toHaveProperty('navigation');
      expect(complete).toHaveBeenCalledTimes(1);
      expect(spy).not.toHaveBeenCalled();
      await expectNoDomainDispatch(f, runId);
    } finally {
      spy.mockRestore();
    }
  });

  it('does not publish a destination if another worker stops the run before the workspace returns', async () => {
    const f = await fixture();
    const release = deferred();
    const manifest = await f.manifest();
    const spy = vi.spyOn(f.workspace, 'manifest').mockImplementationOnce(async () => {
      await release.promise;
      return manifest;
    });
    try {
      const { run_id: runId } = await f.send('Open Virtual Campus.');
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(await f.newController().cancel(f.request(), f.thread, runId)).toMatchObject({ cancelled: true });
      release.resolve();
      await vi.waitFor(async () => {
        expect((await runRecord(runId)).status).toBe('cancelled');
        expect(await f.detail(runId)).not.toHaveProperty('navigation');
      });
      expect(complete).not.toHaveBeenCalled();
      await expectNoDomainDispatch(f, runId);
    } finally {
      release.resolve();
      spy.mockRestore();
    }
  });

  it('keeps navigation unavailable in a selected Simulation', async () => {
    const f = await fixture();
    const now = new Date();
    const scenarioId = randomUUID();
    const simulationId = randomUUID();
    const simulation = simulationSessionExecutionEnvironment({
      institution_id: f.data.schoolId, scenario_id: scenarioId, run_id: simulationId,
      namespace_id: `scenario:${scenarioId}:run:${simulationId}`, virtual_now: now.toISOString(),
      time_zone: 'UTC', source_snapshot_at: now.toISOString(), source_snapshot_ref: 'navigation-fixture',
      expires_at: new Date(now.getTime() + 300_000).toISOString(),
    }, { manifest_ref: 'navigation-fixture', checked_at: now.toISOString() });
    const negotiated = { ...f.request({ question: 'Open Virtual Campus.', client_id: randomUUID(), workspace_context: navigationContext },
      { headers: navigationHeaders }), executionEnvironment: simulation.environment, executionEnvironmentView: simulation.view };
    const spy = vi.spyOn(f.workspace, 'manifest');
    try {
      expect(await f.controller.status(negotiated, { portal: 'principal' })).not.toHaveProperty('navigation_protocol');
      await expect(f.controller.send(negotiated, f.thread)).rejects.toThrow(/Simulation|current workspace could not be confirmed/i);
      await expect(f.controller.send({ ...negotiated, body: { question: 'Open Virtual Campus.', client_id: randomUUID() } },
        f.thread)).rejects.toThrow(/Simulation/i);
      expect(spy).not.toHaveBeenCalled();
      expect(f.dispatch).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
      expect((await sql`SELECT id FROM agent_runs WHERE thread_id=${f.thread}::uuid`.execute(db)).rows).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
});
