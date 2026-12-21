import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentController } from '../src/agent/agent.controller.js';
import { AgentService } from '../src/agent/agent.service.js';
import { AgentMemoryService } from '../src/agent/long-term-memory.js';
import type * as AgentProviders from '../src/agent/providers.js';
import type { AgentGateway } from '../src/agent/gateway.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const {complete,modelIdentity}=vi.hoisted(()=>({
  complete:vi.fn(),
  modelIdentity:{provider:'ollama',model:'isolated-chat-test'},
}));
vi.mock('../src/agent/providers.js', async importOriginal => ({
  ...await importOriginal<typeof AgentProviders>(),
  createAgentModel:()=>({...modelIdentity,complete}),
}));

const enabled=process.env.TEST_DATABASE_ISOLATED==='true';
if(enabled)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const request=(authUser:AuthUser,body:unknown={})=>({authUser,requestId:randomUUID(),body,ip:'127.0.0.1',headers:{},cookies:{}} as AuthenticatedRequest);

describe.skipIf(!enabled)('authorized Assistant conversation and run evidence', () => {
  let db:DatabaseService;
  beforeAll(()=>{
    db=new DatabaseService();
    vi.stubEnv('AGENT_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','ollama');
    vi.stubEnv('AGENT_MODEL','isolated-chat-test');
  });
  afterAll(async()=>{vi.unstubAllEnvs();await db?.destroy();});

  it('projects only the exact owned run lifecycle and leaves expiry recovery to detail', async () => {
    const fixture = await createClassPracticeFixture(db);
    await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', fixture.owner.id).execute();
    const dispatch = vi.fn();
    const memory = new AgentMemoryService(db);
    const agent = new AgentService(db, new RolesService(db), fixture.school, { dispatch } as unknown as AgentGateway, memory);
    const http = new AgentController(agent, memory);
    try {
      const owner = request(fixture.owner), { id: thread } = await http.create(request(fixture.owner, { portal: 'principal' }));
      const { id: otherThread } = await http.create(request(fixture.owner, { portal: 'principal' }));
      const run = randomUUID(), step = randomUUID(), actionId = randomUUID();
      await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,answer,progress,status,provider,model) VALUES
        (${run}::uuid,${thread}::uuid,${randomUUID()}::uuid,'Private question','Private answer','Private progress','running','ollama','fixture')`.execute(db);
      await sql`INSERT INTO agent_tool_steps(id,run_id,capability,kind,input,result) VALUES
        (${step}::uuid,${run}::uuid,'campus_workspace_capacity','read','{}','{"private":"source result"}')`.execute(db);
      const hints=(await sql<{payload:unknown;audience_user_ids:string[];valid:boolean;owner_allowed:boolean;other_allowed:boolean}>`SELECT payload,audience_user_ids,
        event_source_is_valid(school_id,event_type,aggregate_type,aggregate_id,payload) valid,
        event_user_is_authorized(school_id,event_type,payload,${fixture.owner.id}::uuid) owner_allowed,
        event_user_is_authorized(school_id,event_type,payload,${fixture.otherTeacher.id}::uuid) other_allowed
        FROM event_outbox WHERE school_id=${fixture.schoolId}::uuid AND event_type='private_owner.assistant.changed'`.execute(db)).rows;
      expect(hints.length).toBeGreaterThanOrEqual(3);
      for(const hint of hints){
        expect(hint).toMatchObject({audience_user_ids:[fixture.owner.id],valid:true,owner_allowed:true,other_allowed:false});
        expect(JSON.stringify(hint.payload)).not.toMatch(/Private question|Private answer|Private progress/);
      }
      const read = () => http.runLifecycle(owner, thread, run);
      expect(await read()).toEqual({ version: '1', thread_id: thread, run_id: run, phase: 'running' });
      await expect(http.runLifecycle(owner, otherThread, run)).rejects.toThrow('Request not found');
      await expect(http.runLifecycle(request(fixture.learner.actor), thread, run)).rejects.toThrow('Conversation not found');
      await expect(http.runLifecycle({ ...owner, executionEnvironmentView: { mode: 'simulation' } } as AuthenticatedRequest,
        thread, run)).rejects.toThrow('Simulation');
      await sql`UPDATE agent_runs SET lease_expires_at=now()-interval '1 second' WHERE id=${run}::uuid`.execute(db);
      expect((await read()).phase).toBe('reconcile');
      expect((await sql<{ status: string }>`SELECT status FROM agent_runs WHERE id=${run}::uuid`.execute(db)).rows[0]?.status).toBe('running');
      await sql`UPDATE agent_runs SET status='confirmation' WHERE id=${run}::uuid`.execute(db);
      await sql`INSERT INTO agent_actions(id,run_id,capability,input,basis_step_id) VALUES
        (${actionId}::uuid,${run}::uuid,'create_campus_workspace','{"private":"review fields"}',${step}::uuid)`.execute(db);
      expect((await read()).phase).toBe('review');
      await sql`UPDATE agent_actions SET expires_at=now()-interval '1 second' WHERE id=${actionId}::uuid`.execute(db);
      expect((await read()).phase).toBe('reconcile');
      await sql`UPDATE agent_actions SET status='executing',dispatch_claimed_at=now() WHERE id=${actionId}::uuid`.execute(db);
      expect((await read()).phase).toBe('applying');
      await sql`UPDATE agent_actions SET dispatch_claimed_at=now()-interval '13 minutes' WHERE id=${actionId}::uuid`.execute(db);
      expect((await read()).phase).toBe('reconcile');
      await sql`UPDATE agent_actions SET status='uncertain' WHERE id=${actionId}::uuid`.execute(db);
      await sql`UPDATE agent_runs SET status='completed' WHERE id=${run}::uuid`.execute(db);
      expect(await read()).toEqual({ version: '1', thread_id: thread, run_id: run, phase: 'settled' });
      expect(dispatch).not.toHaveBeenCalled();
    } finally { agent.onModuleDestroy(); }
  });

  it('answers a dated attendee request with recorded marks in one model decision', async()=>{
    complete.mockClear();
    const fixture=await createClassPracticeFixture(db);
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',fixture.owner.id).execute();
    const occurrence=randomUUID(),register=randomUUID(),date='2027-02-12';
    const roster=[{person_id:randomUUID(),name:'Jo',status:'late'},{person_id:randomUUID(),name:'Remi',status:null}];
    const dispatch=(cap:{name:string},args:Record<string,unknown>)=>{
      if(cap.name==='scheduled_activities' && args.date===date)return Promise.resolve({items:[{id:occurrence,title:'Design studio',starts_at:date+'T08:00:00Z',ends_at:date+'T09:00:00Z',purpose:'training',can_open_register:true}],total_pages:1});
      if(cap.name==='activity_attendees' && args.occurrence_id===occurrence)return Promise.resolve({register:{id:register,title:'Design studio',state:'draft'},counts:{participants:2,recorded:1,unrecorded:1},roster});
      throw new Error('Unexpected attendee source');
    };
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),fixture.school,{dispatch} as unknown as AgentGateway,memory);
    const http=new AgentController(agent,memory);
    try {
      const thread=(await agent.create(request(fixture.owner,{portal:'principal'}))).id;
      complete.mockResolvedValueOnce({text:'',calls:[{id:'model-call',name:'show_activity_attendees',arguments:{date}}]});
      const {run_id}=await http.send(request(fixture.owner,{question:'Who attended the class on February 12, 2027?',client_id:randomUUID()}),thread);
      await vi.waitFor(async()=>expect((await http.runEvents(request(fixture.owner),thread,run_id)).events.at(-1)).toMatchObject({type:'RUN_FINISHED'}),{timeout:5000});
      const run=(await agent.detail(request(fixture.owner),thread)).runs.find(row=>row.id===run_id);
      expect(run?.answer).toContain('Jo (late)');
      expect(run?.answer).toContain('unmarked for 1');
      expect(run?.answer).not.toContain('Remi');
      expect(complete).toHaveBeenCalledTimes(1);
    } finally {agent.onModuleDestroy();}
  },20000);

  describe('capability-scoped model tools', () => {
    const scheduleSkill = '[Skill schedule-and-register@2]';
    const attendanceSkill = '[Skill attendance-observations-v1@2]';
    const analyticsSkill = '[Skill principal-analysis-v1@2]';
    const date = '2027-02-12';

    beforeEach(() => complete.mockReset());

    async function run(portal: 'principal' | 'student', question: string, dispatch: AgentGateway['dispatch']) {
      const fixture = await createClassPracticeFixture(db);
      const actor = portal === 'principal' ? fixture.owner : fixture.learner.actor;
      await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
      const memory = new AgentMemoryService(db);
      const agent = new AgentService(db, new RolesService(db), fixture.school, { dispatch } as unknown as AgentGateway, memory);
      const http = new AgentController(agent, memory);
      try {
        const { id: thread } = await http.create(request(actor, { portal }));
        const { run_id } = await http.send(request(actor, { question, client_id: randomUUID() }), thread);
        return await vi.waitFor(async () => {
          const result = (await sql<{ id: string; status: string; answer: string; action_id: string | null }>`
            SELECT run.id, run.status, run.answer, action.id AS action_id FROM agent_runs run
            LEFT JOIN agent_actions action ON action.run_id=run.id WHERE run.id=${run_id}::uuid`.execute(db)).rows[0];
          expect(result?.status).toBe('completed');
          return result!;
        }, { timeout: 5_000 });
      } finally { agent.onModuleDestroy(); }
    }

    function modelRequest(index: number) {
      const [messages, tools] = complete.mock.calls[index] as Parameters<AgentProviders.AgentModel['complete']>;
      return { messages, tools, descriptions: tools.map(tool => tool.description).join('\n') };
    }

    const timetable = {
      selected_date: date, class_name: 'Class 7A',
      days: [{ weekday: 5, weekday_label: 'Friday', periods: [
        { display_title: 'Design studio', starts_at: '10:15:00', ends_at: '11:00:00', date },
        { display_title: 'Reading practice', starts_at: '11:15', ends_at: '11:45', date, cancelled: true },
      ] }],
    };

    it('adds attendance guidance once on the next model request after discovery', async () => {
      const occurrence = randomUUID(), register = randomUUID();
      const dispatch = vi.fn<AgentGateway['dispatch']>((capability, input) => {
        if (!input || typeof input !== 'object') throw new Error('Expected source arguments');
        if (capability.name === 'scheduled_activities' && 'date' in input && input.date === date) {
          return Promise.resolve({ items: [{ id: occurrence, title: 'Design studio', starts_at: date + 'T08:00:00Z', ends_at: date + 'T09:00:00Z',
            purpose: 'training', can_open_register: true }], total_pages: 1 });
        }
        if (capability.name === 'activity_attendees' && 'occurrence_id' in input && input.occurrence_id === occurrence) {
          return Promise.resolve({ register: { id: register, title: 'Design studio', state: 'draft' }, counts: { participants: 1, recorded: 1, unrecorded: 0 },
            roster: [{ person_id: randomUUID(), name: 'Jo', status: 'late' }] });
        }
        throw new Error('Unexpected source for the attendance fixture');
      });
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'discover-attendance', name: 'find_tools',
        arguments: { query: 'class attendance and recorded attendees' } }] })
        .mockResolvedValueOnce({ text: '', calls: [{ id: 'read-attendees', name: 'show_activity_attendees', arguments: { date } }] });

      const result = await run('principal', 'Who joined the Design studio by the indoor map on February 12, 2027?', dispatch);
      expect(result.answer).toContain('Jo (late)');
      expect(result.action_id).toBeNull();
      expect(complete).toHaveBeenCalledTimes(2);
      expect(dispatch.mock.calls.map(([capability]) => capability.name)).toEqual(['scheduled_activities', 'activity_attendees']);

      const initial = modelRequest(0), afterDiscovery = modelRequest(1);
      expect(initial.tools).toContainEqual(expect.objectContaining({ name: 'virtual_campus_layout' }));
      expect(initial.tools.some(tool => tool.name === 'activity_attendees')).toBe(false);
      expect(initial.descriptions).not.toContain(scheduleSkill);
      expect(initial.descriptions).not.toContain(attendanceSkill);
      expect(initial.descriptions).not.toContain(analyticsSkill);
      expect(afterDiscovery.messages).toContainEqual(expect.objectContaining({ role: 'tool', callId: 'discover-attendance', name: 'find_tools' }));
      expect(afterDiscovery.tools).toContainEqual(expect.objectContaining({ name: 'scheduled_activities' }));
      expect(afterDiscovery.tools).toContainEqual(expect.objectContaining({ name: 'show_activity_attendees' }));
      expect(afterDiscovery.descriptions.split(scheduleSkill)).toHaveLength(2);
      expect(afterDiscovery.descriptions.split(attendanceSkill)).toHaveLength(2);
      expect(afterDiscovery.messages.filter(message => message.role === 'system').map(message => message.content).join('\n')).not.toContain(scheduleSkill);
    });

    it('keeps staff and principal guidance out of the student timetable request', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>().mockResolvedValue({ ...timetable, days: [] });
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'read-own-timetable', name: 'my_timetable', arguments: { date } }] })
        .mockResolvedValueOnce({ text: 'No periods are listed for that date.', calls: [] });

      const result = await run('student', 'What is my timetable on February 12, 2027?', dispatch);
      expect(result.answer).toBe('No periods are listed for that date.');
      expect(result.action_id).toBeNull();
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0]?.[0].name).toBe('my_timetable');
      expect(complete).toHaveBeenCalledTimes(2);
      for (const index of [0, 1]) {
        const { messages, tools, descriptions } = modelRequest(index);
        expect(tools).toContainEqual(expect.objectContaining({ name: 'my_timetable' }));
        expect(tools.some(tool => ['scheduled_activities', 'show_activity_attendees', 'principal_analytics'].includes(tool.name))).toBe(false);
        const system = messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
        expect(descriptions.split(scheduleSkill)).toHaveLength(2);
        expect(descriptions).toContain('personal teaching or learner timetable');
        for (const skill of [attendanceSkill, analyticsSkill]) {
          expect(descriptions).not.toContain(skill);
          expect(system).not.toContain(skill);
        }
        expect(`${system}\n${descriptions}`).not.toMatch(/scheduled_activities|show_activity_attendees|attendance_register|roster analysis/);
      }
    });

    it('gives the verified personal timetable result to the model for the answer', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>().mockResolvedValue(timetable);
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'show-day', name: 'my_timetable',
        arguments: { date } }] })
        .mockResolvedValueOnce({ text: 'Design studio starts at 10:15. Reading practice is cancelled.', calls: [] });

      const result = await run('student', 'Show my timetable for February 12, 2027.', dispatch);
      expect(result.answer).toBe('Design studio starts at 10:15. Reading practice is cancelled.');
      expect(result.action_id).toBeNull();
      expect(complete).toHaveBeenCalledTimes(2);
      const tool = modelRequest(0).tools.find(tool => tool.name === 'my_timetable');
      expect(tool?.parameters.properties).toHaveProperty('date');
      expect(tool?.parameters.properties).not.toHaveProperty('assistant_response');
      const read = modelRequest(1).messages.find(message => message.role === 'tool' && message.callId === 'show-day');
      expect(JSON.parse(read!.content)).toMatchObject({ data: timetable });
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0]?.[1]).toEqual({ date });
      const evidence = (await sql<{ capability: string; input: unknown }>`SELECT capability,input FROM agent_tool_steps
        WHERE run_id=${result.id}::uuid AND kind='read'`.execute(db)).rows;
      expect(evidence).toEqual([{ capability: 'my_timetable', input: { date } }]);
    });

    it('continues to the model when more Calendar pages remain', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>().mockResolvedValue({
        from: '2027-02-01', until: '2027-02-28', page: 1, total_pages: 2, total: 101, items: [],
      });
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'calendar-page', name: 'published_campus_dates',
        arguments: { date } }] })
        .mockResolvedValueOnce({ text: 'The Calendar result is incomplete.', calls: [] });

      const result = await run('principal', 'Show published Calendar dates in February.', dispatch);
      expect(result.answer).toBe('The Calendar result is incomplete.');
      expect(complete).toHaveBeenCalledTimes(2);
      expect(modelRequest(1).messages).toContainEqual(expect.objectContaining({
        role: 'tool', callId: 'calendar-page', content: expect.stringContaining('"total_pages":2'),
      }));
      expect(dispatch.mock.calls[0]?.[1]).toEqual({ date });
    });

    it('returns a complete Calendar result to the model when the request needs analysis', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>().mockResolvedValue({
        from: '2027-02-01', until: '2027-02-28', page: 1, total_pages: 1, total: 0, items: [],
      });
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'calendar-analysis', name: 'published_campus_dates',
        arguments: { date } }] })
        .mockResolvedValueOnce({ text: 'There are no dates to compare.', calls: [] });

      const result = await run('principal', 'Compare the published Calendar dates in February.', dispatch);
      expect(result.answer).toBe('There are no dates to compare.');
      expect(complete).toHaveBeenCalledTimes(2);
      const read = modelRequest(1).messages.find(message => message.role === 'tool' && message.callId === 'calendar-analysis');
      expect(JSON.parse(read!.content)).toMatchObject({ data: { total_pages: 1, items: [] } });
      expect(dispatch.mock.calls[0]?.[1]).toEqual({ date });
    });

    it('rejects retired presentation arguments before preparing a Calendar change', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>();
      complete.mockResolvedValueOnce({ text: '', calls: [{ id: 'fake-presentation', name: 'publish_campus_date',
        arguments: { title: 'Synthetic date', starts_on: date, assistant_response: 'show_result' } }] })
        .mockResolvedValueOnce({ text: 'The date is awaiting a correctly prepared review.', calls: [] });

      const result = await run('principal', 'Please publish an important campus date.', dispatch);
      expect(result.action_id).toBeNull();
      expect(dispatch).not.toHaveBeenCalled();
      const publish = modelRequest(0).tools.find(tool => tool.name === 'publish_campus_date');
      expect(publish?.parameters.properties).toBeDefined();
      expect(publish?.parameters.properties).not.toHaveProperty('assistant_response');
      expect(modelRequest(1).messages).toContainEqual(expect.objectContaining({
        role: 'tool', callId: 'fake-presentation', content: expect.stringContaining('"code":"invalid_arguments"'),
      }));
    });
  });

  describe('independent observation batches', () => {
    const date = '2027-02-12';
    const timetable = { selected_date: date, class_name: 'Class 7A', days: [] };
    const calendar = { from: '2027-02-01', until: '2027-02-28', page: 1, total_pages: 1, items: [{
      id: randomUUID(), title: 'Science showcase', starts_on: date, ends_on: date,
      state: 'published', category_label: 'School', revision: 1, cancellation_reason: null,
    }] };
    const calls = [
      { id: 'daily-timetable', name: 'my_timetable', arguments: { date } },
      { id: 'published-calendar', name: 'published_campus_dates', arguments: { date } },
    ];
    const question = 'Show my timetable and the published Calendar dates for February 12, 2027.';

    beforeEach(() => complete.mockReset());

    function gate() {
      let open!: () => void;
      const ready = new Promise<void>(resolve => { open = resolve; });
      return { ready, open };
    }

    async function start(dispatch: AgentGateway['dispatch'], prompt = question, portal: 'student' | 'principal' = 'student') {
      const fixture = await createClassPracticeFixture(db);
      const actor = portal === 'student' ? fixture.learner.actor : fixture.owner;
      await db.updateTable('users').set({ pro_features_enabled: true }).where('id', '=', actor.id).execute();
      const memory = new AgentMemoryService(db), roles = new RolesService(db);
      const worker = new AgentService(db, roles, fixture.school, { dispatch } as unknown as AgentGateway, memory);
      const otherWorker = new AgentService(db, roles, fixture.school, { dispatch } as unknown as AgentGateway, memory);
      const client = new AgentController(worker, memory);
      const workerRun = vi.spyOn(worker as unknown as { run(...args: unknown[]): Promise<void> }, 'run');
      const { id: thread } = await client.create(request(actor, { portal }));
      const { run_id: runId } = await client.send(request(actor, { question: prompt, client_id: randomUUID() }), thread);
      return {
        runId,
        settled: workerRun.mock.results[0]!.value,
        cancel: () => otherWorker.cancel(request(actor), thread, runId),
        read: async () => (await sql<{ status: string; answer: string; evidence: { capability: string }[] }>`
          SELECT status,answer,evidence FROM agent_runs WHERE id=${runId}::uuid`.execute(db)).rows[0]!,
        close: () => { worker.onModuleDestroy(); otherWorker.onModuleDestroy(); },
      };
    }

    function secondTurnResults() {
      const [messages] = complete.mock.calls[1] as Parameters<AgentProviders.AgentModel['complete']>;
      return messages.filter(message => message.role === 'tool').map(message => ({
        callId: message.callId, name: message.name, output: JSON.parse(message.content) as unknown,
      }));
    }

    it('starts both independent reads before either returns and correlates reverse completion in call order', async () => {
      const finishTimetable = gate(), finishCalendar = gate(), calendarReturned = gate();
      const completed: string[] = [];
      const dispatch = vi.fn<AgentGateway['dispatch']>(async capability => {
        if (capability.name === 'my_timetable') {
          await finishTimetable.ready;
          completed.push(capability.name);
          return timetable;
        }
        if (capability.name !== 'published_campus_dates') throw new Error('Unexpected source');
        await finishCalendar.ready;
        completed.push(capability.name);
        calendarReturned.open();
        return calendar;
      });
      complete.mockResolvedValueOnce({ text: '', calls })
        .mockResolvedValueOnce({ text: 'No periods are listed. Science showcase is on February 12.', calls: [] });
      const run = await start(dispatch);
      try {
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
        expect(completed).toEqual([]);
        finishCalendar.open();
        await calendarReturned.ready;
        expect(complete).toHaveBeenCalledTimes(1);
        finishTimetable.open();
        await run.settled;
        expect(completed).toEqual(['published_campus_dates', 'my_timetable']);
        expect(complete).toHaveBeenCalledTimes(2);
        expect(secondTurnResults()).toEqual([
          { callId: calls[0]!.id, name: calls[0]!.name, output: expect.objectContaining({ data: timetable }) },
          { callId: calls[1]!.id, name: calls[1]!.name, output: expect.objectContaining({
            data: expect.objectContaining({ items: calendar.items }),
          }) },
        ]);
        expect(await run.read()).toMatchObject({
          status: 'completed', evidence: calls.map(call => ({ capability: call.name })),
        });
      } finally {
        finishTimetable.open();
        finishCalendar.open();
        await run.settled;
        run.close();
      }
    }, 15_000);

    it('keeps an authorized result when another read in its batch is denied', async () => {
      const dispatch = vi.fn<AgentGateway['dispatch']>(capability => {
        if (capability.name === 'my_timetable') return Promise.reject(new ForbiddenException('Timetable access is unavailable.'));
        if (capability.name === 'published_campus_dates') return Promise.resolve(calendar);
        throw new Error('Unexpected source');
      });
      complete.mockResolvedValueOnce({ text: '', calls })
        .mockResolvedValueOnce({ text: 'Science showcase is on February 12. I could not check your timetable.', calls: [] });
      const run = await start(dispatch);
      try {
        await run.settled;
        expect(complete).toHaveBeenCalledTimes(2);
        expect(dispatch).toHaveBeenCalledTimes(2);
        expect(secondTurnResults()).toMatchObject([
          { callId: calls[0]!.id, output: { code: 'access_denied' } },
          { callId: calls[1]!.id, output: { data: { items: calendar.items } } },
        ]);
        expect(await run.read()).toMatchObject({
          status: 'completed', evidence: [{ capability: 'published_campus_dates' }],
        });
      } finally { run.close(); }
    });

    it('prevents in-flight batch results and model continuation after a different worker stops the run', async () => {
      const finishReads = gate();
      const dispatch = vi.fn<AgentGateway['dispatch']>(async capability => {
        await finishReads.ready;
        if (capability.name === 'my_timetable') return timetable;
        if (capability.name === 'published_campus_dates') return calendar;
        throw new Error('Unexpected source');
      });
      complete.mockResolvedValueOnce({ text: '', calls });
      const run = await start(dispatch);
      try {
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
        expect(await run.cancel()).toEqual({ cancelled: true, outcome: 'prevented' });
        finishReads.open();
        await run.settled;
        expect(await run.read()).toMatchObject({ status: 'cancelled', evidence: [] });
        expect(complete).toHaveBeenCalledTimes(1);
        const steps = await sql`SELECT 1 FROM agent_tool_steps WHERE run_id=${run.runId}::uuid AND kind='read'`.execute(db);
        expect(steps.rows).toHaveLength(0);
      } finally {
        finishReads.open();
        await run.settled;
        run.close();
      }
    }, 15_000);

    it('waits for an authorized occurrence before dispatching a read that uses its ID', async () => {
      const occurrence = randomUUID();
      const finishSchedule = gate();
      let scheduleReturned = false;
      const dispatch = vi.fn<AgentGateway['dispatch']>(async (capability, input) => {
        if (capability.name === 'scheduled_activities') {
          await finishSchedule.ready;
          scheduleReturned = true;
          return { items: [{ id: occurrence, title: 'Design studio', starts_at: date + 'T08:00:00Z',
            ends_at: date + 'T09:00:00Z', purpose: 'training' }], total_pages: 1 };
        }
        if (capability.name !== 'activity_attendees' || !scheduleReturned) throw new Error('Missing schedule prerequisite');
        expect(input).toEqual({ occurrence_id: occurrence });
        return { register: null, counts: { participants: 0, recorded: 0, unrecorded: 0 }, roster: [] };
      });
      complete.mockResolvedValueOnce({ text: '', calls: [
        { id: 'schedule', name: 'scheduled_activities', arguments: { date } },
        { id: 'recorded-attendees', name: 'activity_attendees', arguments: { occurrence_id: occurrence } },
      ] }).mockResolvedValueOnce({ text: 'Design studio has no recorded attendance.', calls: [] });
      const run = await start(dispatch, 'Show my scheduled activities and recorded attendance for February 12, 2027.', 'principal');
      try {
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
        finishSchedule.open();
        await run.settled;
        expect(dispatch.mock.calls.map(([capability]) => capability.name)).toEqual(['scheduled_activities', 'activity_attendees']);
        expect(secondTurnResults()).toMatchObject([
          { callId: 'schedule', output: { data: { items: [{ id: occurrence }] } } },
          { callId: 'recorded-attendees', output: { data: { roster: [] } } },
        ]);
        expect(await run.read()).toMatchObject({
          status: 'completed', evidence: [{ capability: 'scheduled_activities' }, { capability: 'activity_attendees' }],
        });
      } finally {
        finishSchedule.open();
        await run.settled;
        run.close();
      }
    }, 15_000);

    it('keeps a batch containing a write serial and stages its exact review without dispatching it', async () => {
      const finishCalendar = gate();
      let calendarReturned = false;
      const dispatch = vi.fn<AgentGateway['dispatch']>(async capability => {
        if (capability.name === 'published_campus_dates') {
          await finishCalendar.ready;
          calendarReturned = true;
          return calendar;
        }
        if (!calendarReturned) throw new Error('The preceding Calendar read is still pending');
        if (capability.name === 'scheduled_activities') return { items: [], total_pages: 1 };
        if (capability.name === 'campus_date_publication_basis') return { from: date, until: date, can_manage: true };
        throw new Error('Unexpected operation');
      });
      complete.mockResolvedValueOnce({ text: '', calls: [
        calls[1]!,
        { id: 'daily-schedule', name: 'scheduled_activities', arguments: { date } },
        { id: 'prepare-publication', name: 'publish_campus_date', arguments: { title: 'Curriculum night', starts_on: date } },
      ] });
      const run = await start(dispatch, 'Show the published dates and timetable, then publish Curriculum night in Calendar on February 12, 2027.', 'principal');
      try {
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
        finishCalendar.open();
        await run.settled;
        expect(dispatch.mock.calls.map(([capability]) => capability.name)).toEqual([
          'published_campus_dates', 'scheduled_activities', 'campus_date_publication_basis',
        ]);
        expect(await run.read()).toMatchObject({
          status: 'confirmation', evidence: [
            { capability: 'published_campus_dates' }, { capability: 'scheduled_activities' }, { capability: 'campus_date_publication_basis' },
          ],
        });
        const actions = await sql`SELECT capability,status,dispatch_claimed_at FROM agent_actions WHERE run_id=${run.runId}::uuid`.execute(db);
        expect(actions.rows).toEqual([{ capability: 'publish_campus_date', status: 'pending', dispatch_claimed_at: null }]);
        expect(complete).toHaveBeenCalledTimes(1);
      } finally {
        finishCalendar.open();
        await run.settled;
        run.close();
      }
    }, 15_000);
  });

  describe('bounded adaptive reasoning',()=>{
    const reasoning={id:'plan',name:'request_deeper_reasoning',arguments:{reason:'ambiguous_target'}};
    beforeEach(()=>{
      complete.mockReset();
      Object.assign(modelIdentity,{provider:'vertex',model:'gemini-3.8-flash'});
    });
    afterEach(()=>{Object.assign(modelIdentity,{provider:'ollama',model:'isolated-chat-test'});});

    async function harness(dispatch=vi.fn()) {
      const fixture=await createClassPracticeFixture(db);
      await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',fixture.owner.id).execute();
      const memory=new AgentMemoryService(db);
      const agent=new AgentService(db,new RolesService(db),fixture.school,{dispatch} as unknown as AgentGateway,memory);
      const http=new AgentController(agent,memory);
      const {id:thread}=await agent.create(request(fixture.owner,{portal:'principal'}));
      const signedIn=(body: unknown={})=>request(fixture.owner,body);
      async function run(question:string) {
        const {run_id}=await http.send(signedIn({question,client_id:randomUUID()}),thread);
        const read=async()=>(await http.runEvents(signedIn(),thread,run_id)).events;
        await vi.waitFor(async()=>expect((await read()).at(-1)).toMatchObject({type:'RUN_FINISHED'}),{timeout:15000});
        const escalations=(await sql<{metadata:{reason:string;turn:number}}>`SELECT metadata FROM audit_events
          WHERE target_id=${run_id}::uuid AND action='agent.reasoning.escalated'`.execute(db)).rows.map(row=>row.metadata);
        return {run_id,events:await read(),escalations};
      }
      return {run,dispatch};
    }

    const efforts=()=>complete.mock.calls.map(call=>call[4]);
    const offersReasoning=(index:number)=>complete.mock.calls[index]?.[1]
      .some((tool:{name:string})=>tool.name===reasoning.name);

    it('starts on Medium even with sequence language and accepts a necessary user clarification',async()=>{
      const {run,dispatch}=await harness();
      complete.mockResolvedValueOnce({text:'Which learner should I check?',calls:[]});
      const result=await run('Find the attendance entry and then compare it with yesterday.');
      expect(efforts()).toEqual(['medium']);
      expect(offersReasoning(0)).toBe(true);
      expect(result.escalations).toEqual([]);
      expect(JSON.stringify(result.events)).toContain('Which learner should I check?');
      expect(dispatch).not.toHaveBeenCalled();
    },30000);

    it('keeps the sourced records across one High decision, then returns to Medium for an API read',async()=>{
      const campusId=randomUUID();
      const directory={can_edit:true,campuses:[{id:campusId,name:'Oak Hall',code:'OAK'}]};
      const dispatch=vi.fn().mockResolvedValue(directory);
      const {run}=await harness(dispatch);
      const messages:AgentProviders.ModelMessage[][]=[];
      const replies=[
        {text:'',calls:[{id:'layout-read',name:'virtual_campus_layout',arguments:{}}]},
        {text:'',calls:[reasoning]},
        {text:'',calls:[{id:'discover',name:'find_tools',arguments:{query:'campus map'}}]},
        {text:'',calls:[{id:'second-layout-read',name:'virtual_campus_layout',arguments:{}}]},
        {text:'Oak Hall is on the current campus map.',calls:[]},
      ];
      for(const reply of replies)complete.mockImplementationOnce((context:AgentProviders.ModelMessage[])=>{
        messages.push(structuredClone(context));
        return Promise.resolve(reply);
      });
      const result=await run('Which library fits tomorrow’s club on the map?');
      expect(efforts()).toEqual(['medium','medium','high','medium','medium']);
      expect([0,1,2,3].map(offersReasoning)).toEqual([true,true,false,false]);
      const groundedRead=messages[1]?.find(message=>message.callId==='layout-read');
      expect(groundedRead).toMatchObject({role:'tool',name:'virtual_campus_layout',content:expect.stringContaining('Oak Hall')});
      expect(messages[2]).toContainEqual(groundedRead);
      const approval=messages[2]?.find(message=>message.callId==='plan');
      expect(approval).toMatchObject({role:'tool',name:'request_deeper_reasoning'});
      expect(JSON.parse(approval!.content)).toMatchObject({granted:true});
      expect(result.escalations).toEqual([expect.objectContaining({reason:'ambiguous_target',turn:2})]);
      expect(JSON.stringify(result.events)).toContain('Oak Hall is on the current campus map.');
      const calls = dispatch.mock.calls as Array<[{ name: string }, ...unknown[]]>;
      expect(calls.length).toBeGreaterThanOrEqual(2);
      expect(calls.every(([capability]) => capability.name === 'virtual_campus_layout')).toBe(true);
      const actions=(await sql<{count:number}>`SELECT count(*)::int AS count FROM agent_actions WHERE run_id=${result.run_id}::uuid`.execute(db)).rows[0];
      expect(actions?.count).toBe(0);
    },30000);

    it('discards every call in a mixed escalation batch and continues on Medium',async()=>{
      const {run,dispatch}=await harness();
      const layout={id:'layout',name:'virtual_campus_layout',arguments:{}};
      complete.mockResolvedValueOnce({text:'',calls:[reasoning,layout]});
      complete.mockResolvedValueOnce({text:'Which campus should I open?',calls:[]});
      const result=await run('Bring up the school grounds.');
      expect(efforts()).toEqual(['medium','medium']);
      const replies=(complete.mock.calls[1]?.[0] as AgentProviders.ModelMessage[]).filter(message=>message.role==='tool');
      expect(replies.map(message=>({id:message.callId,name:message.name}))).toEqual([
        {id:'plan',name:'request_deeper_reasoning'},
        {id:'layout',name:'virtual_campus_layout'},
      ]);
      expect(replies.every(message=>JSON.parse(message.content).code==='separate_reasoning_step')).toBe(true);
      expect(result.escalations).toEqual([]);
      expect(dispatch).not.toHaveBeenCalled();
    },30000);

    it.each([
      {reason:'invalid_tool_arguments',call:{name:'find_tools',arguments:{query:42}}},
      {reason:null,call:{name:'virtual_campus_layout',arguments:{}}},
    ])('uses High only for recoverable invalid arguments, with expected reason $reason',async({reason,call})=>{
      const dispatch=vi.fn().mockRejectedValue(new ForbiddenException('The campus map is outside your current access.'));
      const {run}=await harness(dispatch);
      complete.mockResolvedValueOnce({text:'',calls:[{id:'first-choice',...call}]});
      complete.mockResolvedValueOnce({text:'Choose a campus to continue.',calls:[]});
      const result=await run('Read the authorized campus map.');
      expect(efforts()).toEqual(['medium',reason?'high':'medium']);
      expect(offersReasoning(1)).toBe(false);
      expect(result.escalations).toEqual(reason?[expect.objectContaining({reason})]:[]);
      expect(dispatch).toHaveBeenCalledTimes(reason?0:1);
    },30000);
  });

  it('reads explicit public web requests without a model or sending the app context, and retains only safe source cards', async () => {
    complete.mockClear();
    vi.stubEnv('CAMPUS_FLOOR_PLAN_FREE_SEARCH_ENABLED','true');
    vi.stubEnv('AGENT_PROVIDER','vertex');
    vi.stubEnv('AGENT_ENABLED_UNTIL','2000-01-01T00:00:00Z');
    const fixture=await createClassPracticeFixture(db);
    await db.updateTable('users').set({pro_features_enabled:true}).where('id','=',fixture.owner.id).execute();
    const dispatch=vi.fn();
    const gateway={dispatch} as unknown as AgentGateway;
    const memory=new AgentMemoryService(db);
    const agent=new AgentService(db,new RolesService(db),fixture.school,gateway,memory);
    const http=new AgentController(agent,memory);
    const {id:threadId}=await agent.create(request(fixture.owner,{portal:'principal'}));
    const sourceUrl='https://science.nasa.gov/moon/';
    const outbound:unknown[]=[], inFlight:string[]=[];
    const fetch=vi.spyOn(globalThis,'fetch').mockImplementation((endpoint,options)=>{
      if(typeof endpoint!=='string'||typeof options?.body!=='string')throw new Error('Expected a fixed MCP endpoint and JSON body.');
      expect(endpoint).toMatch(/^https:\/\/mcp\.exa\.ai\/mcp\?tools=web_(search|fetch)_exa$/u);
      const body=JSON.parse(options.body) as {method:string;id:number;params:{name?:string;arguments?:unknown}};
      const selected=endpoint.endsWith('web_search_exa')?'web_search_exa':'web_fetch_exa';
      if(body.method==='notifications/initialized')return Promise.resolve(new Response(null,{status:202}));
      const reply=(result:unknown)=>Promise.resolve(Response.json({jsonrpc:'2.0',id:body.id,result}));
      if(body.method==='initialize')return reply({protocolVersion:'2025-03-26'});
      if(body.method==='tools/list')return reply({tools:[{name:selected}]});
      outbound.push(body.params.arguments);
      const text=selected==='web_search_exa'
        ? `Title: NASA Moon\nURL: ${sourceUrl}\nHighlights: Moon observation.\n---\nTitle: Unsafe\nURL: https://127.0.0.1/`
        : `# NASA Moon\nURL: ${sourceUrl}\n\nPublic information about the Moon.`;
      return sql<{progress:string}>`SELECT progress FROM agent_runs WHERE thread_id=${threadId}::uuid AND status='running'`.execute(db)
        .then(({rows})=>{ inFlight.push(...rows.map(row=>row.progress)); return reply({content:[{type:'text',text}]}); });
    });
    try {
      async function browse(question:string) {
        const body={question,client_id:randomUUID()};
        const {run_id}=await http.send(request(fixture.owner,body),threadId);
        await vi.waitFor(async()=>expect((await http.runEvents(request(fixture.owner),threadId,run_id)).events.at(-1)).toMatchObject({type:'RUN_FINISHED'}),{timeout:5000});
        expect(await http.send(request(fixture.owner,body),threadId)).toEqual({run_id});
        return (await http.runEvents(request(fixture.owner),threadId,run_id)).events;
      }
      const search=await browse('Search the web for lunar observations');
      expect(search).toContainEqual(expect.objectContaining({type:'CUSTOM',name:'thatcampus.public-web-source',value:{version:1,
        source:{id:expect.any(String),title:'NASA Moon',url:sourceUrl,description:'Moon observation.'}}}));
      const read=await browse(`Read this public page ${sourceUrl}`);
      expect(read).toContainEqual(expect.objectContaining({type:'CUSTOM',name:'thatcampus.public-web-source',value:{version:1,
        source:{id:expect.any(String),title:'NASA Moon',url:sourceUrl,description:'Public information about the Moon.'}}}));
      const invalid=await browse('Read this public page https://science.nasa.gov/moon/?token=secret');
      expect(invalid.some(event=>event.type==='CUSTOM')).toBe(false);
      const simulation={...request(fixture.owner,{question:'Search the web for lunar observations',client_id:randomUUID()}),
        executionEnvironmentView:{mode:'simulation'}} as AuthenticatedRequest;
      await expect(http.send(simulation,threadId)).rejects.toThrow('Simulation');
      expect(outbound).toEqual([{query:'lunar observations',numResults:5},{urls:[sourceUrl],maxCharacters:700}]);
      expect(inFlight).toEqual(['Searching the web','Reading the page']);
      expect(complete).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      const detail=await http.detail(request(fixture.owner),threadId);
      expect(detail.runs[0]).toMatchObject({public_web_sources:[{url:sourceUrl}]});
      const stored=(await sql<{result:unknown}>`SELECT step.result FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
        WHERE run.thread_id=${threadId}::uuid AND step.capability='assistant_public_web_lookup'`.execute(db)).rows;
      expect(stored).toHaveLength(2);
      expect(JSON.stringify(stored)).not.toContain('description');
      await expect(http.detail(request(fixture.learner.actor),threadId)).rejects.toThrow('Conversation not found');
    } finally { fetch.mockRestore(); }
  },20000);
});
