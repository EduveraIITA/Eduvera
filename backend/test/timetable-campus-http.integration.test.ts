import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import type { CampusTermWindow } from "../../packages/contracts/src/wire/features/campusTermWindows.js";
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { comparable, type PlanPeriod } from '../src/day-plans/contracts.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { WorkspaceRepository } from '../src/workspace/workspace.repository.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/timetable_campus_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();
const dateAfter = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
type Plan = { id: string; source: 'academic' | 'activity' };
type Page = { items: Plan[]; total: number; campuses: Array<{ id: string; name: string }> };

describe.runIf(enabled)('Campus filtering through authenticated timetable planning', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('reads the exact guardian leave authority for a linked learner and denies the unrelated learner', async () => {
    const password = `Synthetic-guardian-authority-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const guardian = app.session();
    await guardian.login(f.guardian.username, password, f.schoolId);
    const path = '/api/v1/screens/parent/leave-authority/?student_id=';
    expect(await guardian.json(path + f.learner.id)).toMatchObject({
      student_id: f.learner.id, revision: 1, enabled: expect.any(Boolean), effective: expect.any(Boolean),
    });
    expect((await guardian.request(path + f.secondLearner.id)).status).toBe(404);
  });

  it('shows active teaching from retained effective timetable records on Today without creating a register', async () => {
    const password = `Fictional-active-schedule-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const teacher = app.session(), guardian = app.session(), learner = app.session(), unrelated = app.session();
    await Promise.all(([[teacher,f.teacher],[guardian,f.guardian],[learner,f.learner.actor],[unrelated,f.otherTeacher]] as const)
      .map(([session, actor]) => session.login(actor.username,password,f.schoolId)));
    const title = "Synthetic active Mathematics";
    // A retained record from before temporal projection was enabled. The
    // institution already treats it as a published teaching period.
    await db.updateTable("timetable_slots").set({slot_type:"class",starts_at:"00:00",ends_at:"23:59:59.999999",title})
      .where("id","=",f.first).executeTakeFirstOrThrow();
    const today = await teacher.json<{periods:{id:string;title:string}[]}>(
      `/api/v1/day-plans/teacher?school_id=${f.schoolId}&date=${f.date}`);
    expect(today.periods).toContainEqual(expect.objectContaining({id:f.first,title}));
    type Workspace = {today:{now:{title:string;href:string}[]}};
    const get = (session: typeof teacher,campus?: string) => session.json<Workspace>("/api/v1/workspace/?projection_only=1"+(campus?`&campus_id=${campus}`:""));
    const current = (view: Workspace) => view.today.now.filter(row=>row.title===title);
    expect(current(await get(teacher,f.north.id))).toEqual([expect.objectContaining({href:expect.stringContaining("date="+f.date)})]);
    expect(current(await get(teacher,f.south.id))).toEqual([]);
    expect(current(await get(unrelated))).toEqual([]);
    expect(current(await get(learner))).toEqual([expect.objectContaining({href:expect.stringContaining(`student_id=${f.learner.id}`)})]);
    expect(current(await get(guardian))).toEqual([expect.objectContaining({href:expect.stringContaining("scope=dependent")})]);
    expect((await sql`SELECT id FROM campus_model_schedule_occurrences WHERE school_id=${f.schoolId}::uuid`.execute(db)).rows).toEqual([]);
    expect((await sql`SELECT id FROM attendance_session_registers WHERE school_id=${f.schoolId}::uuid`.execute(db)).rows).toEqual([]);
    if (process.env.ACTIVE_TODAY_WORLD_TARGET) {
      const time = new Date().toISOString(), runId = randomUUID(), scenarioId = randomUUID();
      const namespace = `scenario:${scenarioId}:run:${runId}` as const;
      const store = new SimulationSnapshotStore(source,requireIsolatedTestDatabaseUrl(process.env.ACTIVE_TODAY_WORLD_TARGET),2);
      try {
        const captured = await store.capture(f.schoolId,time);
        const branch = await createSimulationBranch(store.pool,captured,{run_id:runId,school_id:f.schoolId,scenario_id:scenarioId,namespace_id:namespace});
        const driver = new SimulationBranchDriver(store.pool,branch,captured), compiler = new PostgresDialect({pool:store.pool});
        const world = new Kysely<Database>({dialect:{
          createDriver:()=>driver,createAdapter:()=>compiler.createAdapter(),createQueryCompiler:()=>compiler.createQueryCompiler(),
          createIntrospector:connection=>compiler.createIntrospector(connection),
        }}) as DatabaseService;
        const environment = simulationRequestEnvironment({institution_id:f.schoolId,scenario_id:scenarioId,run_id:runId,virtual_now:time,
          source_snapshot_ref:`sha256:${captured.content_hash}`,manifest_ref:"active-today-test",checked_at:time});
        try {
          await executionEnvironmentStorage.run(environment,async()=>{
            const repository = new WorkspaceRepository(world,new ResponsibilityProjectionService(new CampusModelCoreService(world)));
            const snapshot = await repository.load({user_id:f.teacher.id,school_id:f.schoolId,at:new Date(time),execution_environment:environment});
            const records = () => repository.legacyAcademicDay(snapshot,f.teacher.id,f.date,new Date(time));
            expect(await records()).toContainEqual(expect.objectContaining({legacy_period_id:f.first,viewer_teaches:true}));
            await world.insertInto("school_calendar_days").values({school_id:f.schoolId,date:f.date,label:"Selected-world closure",is_instructional:false}).execute();
            expect(await records()).toEqual([]);
          });
          expect(current(await get(teacher))).toHaveLength(1);
        } finally { await world.destroy(); }
      } finally { await store.pool.end(); }
    }

    await db.insertInto("school_calendar_days").values({school_id:f.schoolId,date:f.date,label:"Fictional closure",is_instructional:false}).execute();
    expect(current(await get(teacher))).toEqual([]);
    expect(current(await get(learner))).toEqual([]);
  },60_000);

  it('saves and resets an exact campus term window while preserving the institution term and authorization', async () => {
    const password = `Fictional-term-window-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), teacher = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await teacher.login(f.teacher.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}/campus-term-windows/${f.termId}`;
    const path = root + '/' + f.south.id;
    const before = await owner.json<CampusTermWindow>(path);
    expect(before).toMatchObject({ revision: 0, override: null, campus_id: f.south.id, term_id: f.termId });
    const dates = before.institution_term;
    const body = { request_id: randomUUID(), expected_revision: 0, expected_term_revision: before.term_revision,
      override: { starts_on: dates.starts_on, ends_on: dates.starts_on } };
    expect((await teacher.request(path)).status).toBe(403);
    expect((await teacher.request(path, 'PUT', body)).status).toBe(403);
    expect((await owner.request(root + '/' + randomUUID())).status).toBe(404);
    expect((await owner.request(path, 'PUT', body, false)).status).toBe(403);
    expect((await owner.request(path, 'PUT', { ...body, override: { starts_on: dates.starts_on, ends_on: '2099-01-01' } })).status).toBe(400);
    const saved = await owner.json(path, 'PUT', body);
    expect(saved).toMatchObject({ revision: 1, override: body.override });
    expect(await owner.json(path, 'PUT', body)).toEqual(saved);
    expect((await owner.request(path, 'PUT', { ...body, override: null })).status).toBe(409);
    expect((await owner.request(path, 'PUT', { ...body, request_id: randomUUID() })).status).toBe(412);
    expect(await owner.json(root + '/' + f.north.id)).toMatchObject({ revision: 0, override: null, institution_term: dates });
    expect(await owner.json('/api/v1/schedule-planning?term_id=' + f.termId)).toMatchObject({
      campus_term_windows: [{ campus_id: f.south.id, ...body.override }],
    });
    await owner.json(path, 'PUT', { ...body, request_id: randomUUID(), expected_revision: 1, override: null });
    expect(await owner.json(path)).toMatchObject({ revision: 2, override: null, institution_term: dates });
    expect(await owner.json('/api/v1/schedule-planning?term_id=' + f.termId)).toMatchObject({ campus_term_windows: [] });
  }, 60_000);

  it('uses effective branch dates after the institution term narrows and explains when no days remain', async () => {
    const password = `Fictional-overlap-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    const path = `/api/v1/schools/${f.schoolId}/campus-term-windows/${f.termId}/${f.south.id}`;
    const initial = await owner.json<CampusTermWindow>(path);
    const override = { starts_on: dateAfter(7), ends_on: dateAfter(10) };
    await owner.json(path, 'PUT', { request_id: randomUUID(), expected_revision: 0,
      expected_term_revision: initial.term_revision, override });
    const term = await db.selectFrom('academic_terms').select(['name', 'academic_year', 'is_active', 'attendance_threshold'])
      .where('school_id', '=', f.schoolId).where('id', '=', f.termId).executeTakeFirstOrThrow();
    const termPath = `/api/v1/schools/${f.schoolId}/catalog/terms/${f.termId}/`;
    const narrow = (starts_on: string, revision: number) => owner.json<{ revision: number }>(termPath, 'PATCH', {
      ...term, attendance_threshold: Number(term.attendance_threshold), starts_on, ends_on: dateAfter(14),
      expected_revision: revision, confirmed: true, change_reason: 'Review the synthetic revised term dates.',
    });
    const narrowed = await narrow(dateAfter(8), initial.term_revision);
    expect(await owner.json(path)).toMatchObject({ override, institution_term: { starts_on: dateAfter(8), ends_on: dateAfter(14) } });
    const planner = '/api/v1/schedule-planning';
    expect(await owner.json(planner + '?term_id=' + f.termId)).toMatchObject({
      campus_term_windows: [{ campus_id: f.south.id, starts_on: dateAfter(8), ends_on: dateAfter(10) }],
    });
    const prepare = (starts_on: string, ends_on: string) => owner.request(planner + '/drafts', 'POST', {
      school_id: f.schoolId, idempotency_key: randomUUID(), term_id: f.termId, class_section_id: f.classId, starts_on, ends_on,
    });
    const clipped = await prepare(dateAfter(8), dateAfter(11));
    expect(clipped.status).toBe(400);
    expect(await clipped.text()).toContain(`${dateAfter(8)} through ${dateAfter(10)}`);

    const separated = await narrow(dateAfter(11), narrowed.revision);
    const disjoint = await prepare(dateAfter(11), dateAfter(14));
    expect(disjoint.status).toBe(400);
    expect(await disjoint.text()).toContain('South Campus has no dates within the current institution term');
    expect(await owner.json(path)).toMatchObject({ revision: 1, override, term_revision: separated.revision });
    await owner.json(path, 'PUT', { request_id: randomUUID(), expected_revision: 1,
      expected_term_revision: separated.revision, override: null });
    expect(await owner.json(planner + '?term_id=' + f.termId)).toMatchObject({ campus_term_windows: [] });
  }, 60_000);

  it('rechecks period campus term dates at Daily Plan publication and allows corrections and cancellations', async () => {
    const password = `Fictional-day-plan-window-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    const date = dateAfter(7), campusDates = dateAfter(8);
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const path = '/api/v1/day-plans';
    const result = await owner.json<{ id: string; revision: number }>(path, 'POST', { ...command(), date, class_section_id: f.classId });
    const planPath = path + '/' + result.id;
    type Period = {
      subject_id?: string | null; period_number: number; starts_at: string; ends_at: string; title: string;
      slot_type: 'class' | 'break' | 'activity'; room: string; space_id?: string | null; teacher_user_id: string | null;
      cancelled: boolean; materials: string[];
    };
    const read = () => owner.json<{ periods: Period[]; term_window_issues: unknown[] }>(planPath + '?school_id=' + f.schoolId);
    const current = await read();
    const periods: Period[] = current.periods.map(row => ({
      subject_id: row.subject_id ?? null, period_number: row.period_number, starts_at: row.starts_at.slice(0, 5),
      ends_at: row.ends_at.slice(0, 5), title: row.title, slot_type: row.slot_type, room: row.room,
      space_id: row.space_id ?? null, teacher_user_id: row.teacher_user_id, cancelled: row.cancelled, materials: row.materials,
    }));
    expect(periods).toHaveLength(2);
    const northern = periods.find(row => row.space_id === f.north.room)!;
    const southern = periods.find(row => row.space_id === null)!;
    expect(northern).toBeDefined();
    expect(southern).toBeDefined();
    const save = (revision: number, draft: Period[]) => owner.json<{ revision: number }>(planPath + '/save', 'POST',
      { ...command(), expected_revision: revision, reason: 'Reviewed daily adjustment', notice: '', periods: draft });
    const draft = await save(result.revision, [
      { ...northern, starts_at: '09:05' },
      { ...southern, starts_at: '10:05' },
    ]);
    expect((await read()).term_window_issues).toEqual([]);
    const windows = `/api/v1/schools/${f.schoolId}/campus-term-windows/${f.termId}`;
    for (const id of [f.north.id, f.south.id]) {
      const source = await owner.json<CampusTermWindow>(windows + '/' + id);
      await owner.json(windows + '/' + id, 'PUT', { request_id: randomUUID(),
        expected_revision: source.revision, expected_term_revision: source.term_revision,
        override: { starts_on: campusDates, ends_on: source.institution_term.ends_on } });
    }
    expect((await read()).term_window_issues).toEqual([
      expect.objectContaining({ period_number: northern.period_number, campus_name: 'North Campus', starts_on: campusDates }),
      expect.objectContaining({ period_number: southern.period_number, campus_name: 'South Campus', starts_on: campusDates }),
    ]);
    const publish = (revision: number) => owner.request(planPath + '/publish', 'POST', { ...command(), expected_revision: revision });
    const refused = await publish(draft.revision);
    expect(refused.status).toBe(400);
    expect(await read()).toMatchObject({ revision: draft.revision, published_version: null });
    const safe = await save(draft.revision, [
      { ...northern, materials: ['Updated materials'] },
      { ...southern, cancelled: true },
    ]);
    expect((await read()).term_window_issues).toEqual([]);
    expect((await publish(safe.revision)).status).toBe(200);
    expect(await read()).toMatchObject({ draft_version: null, periods: [
      expect.objectContaining({ period_number: northern.period_number, space_id: f.north.room, materials: ['Updated materials'] }),
      expect.objectContaining({ period_number: southern.period_number, cancelled: true }),
    ] });
  }, 60_000);

  it('uses exact campus rooms and retains the reviewed room through Daily Plan publication', async () => {
    const password = `Fictional-daily-room-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), teacher = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await teacher.login(f.teacher.username, password, f.schoolId);
    const date = dateAfter(7), root = '/api/v1/day-plans';
    const key = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const options = `${root}/options?school_id=${f.schoolId}&date=${date}`;
    const virtual = await db.insertInto('campus_spaces').values({ school_id: f.schoolId, campus_id: f.south.id,
      name: 'Virtual workshop', code: 'VIRTUAL-WORKSHOP', kind: 'virtual',
    }).returning('id').executeTakeFirstOrThrow();
    const dorm = await db.insertInto('campus_spaces').values({ school_id: f.schoolId, campus_id: f.south.id,
      name: 'Synthetic residence', code: 'RESIDENCE', kind: 'residential_room',
    }).returning('id').executeTakeFirstOrThrow();
    const accommodation = `/api/v1/schools/${f.schoolId}/facilities/accommodation`;
    const type = await owner.json<{ id: string }>(accommodation + '/room-types', 'POST', {
      command_id: randomUUID(), expected_revision: 0, name: 'Synthetic residence type', default_capacity: 1, allocation_mode: 'whole_room',
    });
    await owner.json(accommodation + '/rooms', 'POST', {
      command_id: randomUUID(), expected_revision: 0, space_id: dorm.id, room_type_id: type.id, sleeping_capacity: 1, allocation_mode: 'whole_room',
    });
    const result = await owner.json<{ period_places: Array<{ id: string; label: string }> }>(options);
    expect(result.period_places).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: f.north.room, label: 'North Campus › Room 101 (ROOM-101)' }),
      expect.objectContaining({ id: f.south.room, label: 'South Campus › Room 101 (ROOM-101)' }),
    ]));
    expect(result.period_places.some(place => place.id === virtual.id || place.id === dorm.id)).toBe(false);
    expect((await teacher.request(options)).status).toBe(403);
    const plan = await owner.json<{ id: string; revision: number }>(root, 'POST', { ...key(), date, class_section_id: f.classId });
    const path = root + '/' + plan.id;
    const first = { subject_id: null, period_number: 1, starts_at: '09:00', ends_at: '09:45', title: 'Day workshop',
      slot_type: 'activity', room: 'An alternate description', space_id: f.privateCampus.room, teacher_user_id: f.teacher.id,
      cancelled: false, materials: [] };
    const save = (revision: number, space_id: string, room: string) => owner.json<{ revision: number }>(path + '/save', 'POST',
      { ...key(), expected_revision: revision, reason: 'One-day venue change', notice: '', periods: [{ ...first, space_id, room }] });
    const publish = (revision: number) => owner.request(path + '/publish', 'POST', { ...key(), expected_revision: revision });
    const read = () => owner.json(path + '?school_id=' + f.schoolId);
    const conflict = await save(plan.revision, f.privateCampus.room, first.room);
    expect(await read()).toMatchObject({ conflicts: [expect.objectContaining({ type: 'room', period_number: 1 })] });
    expect((await publish(conflict.revision)).status).toBe(400);
    const corrected = await save(conflict.revision, f.south.room, 'Room 101');
    expect(await read()).toMatchObject({ conflicts: [], periods: [expect.objectContaining({ space_id: f.south.room })] });
    expect((await publish(corrected.revision)).status).toBe(200);
    expect(await read()).toMatchObject({ draft_version: null, published_periods: [expect.objectContaining({ space_id: f.south.room })] });
    expect(await owner.json(options)).toMatchObject({ schedule: expect.arrayContaining([
      expect.objectContaining({ class_section_id: f.classId, title: first.title, space_id: f.south.room }),
    ]) });
  }, 60_000);

  it('preserves exact recurring rooms, validates the linked campus and keeps older saves compatible', async () => {
    const password = `Recurring-room-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    const root = '/api/v1/schedule-planning', screen = root + '?term_id=' + f.termId;
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    type Period = { id: string; weekday: number; period_number: number; starts_at: string; ends_at: string; subject_id: string | null;
      teacher_user_id: string | null; title: string; slot_type: string; room: string; space_id?: string | null };
    type Draft = { id: string; revision: number; periods: Period[] };
    const read = async (id: string) => (await owner.json<{ versions: Draft[] }>(screen)).versions.find(version => version.id === id)!;
    expect(await owner.json(screen)).toMatchObject({ recurring_places: expect.arrayContaining([
      expect.objectContaining({ id: f.north.room, label: 'North Campus › Room 101 (ROOM-101)' }),
      expect.objectContaining({ id: f.south.room, label: 'South Campus › Room 101 (ROOM-101)' }),
    ]) });
    const [seeded] = (await sql<{ id: string; revision: number }>`
      SELECT id, revision FROM schedule_versions
      WHERE school_id=${f.schoolId}::uuid AND class_section_id=${f.classId}::uuid AND planning_origin='academic'
    `.execute(db)).rows;
    if (!seeded) throw new Error('Expected a seeded recurring draft');
    await owner.json(root + '/' + seeded.id + '/discard', 'POST', { ...command(), expected_revision: seeded.revision });
    const date = dateAfter(7), until = dateAfter(13);
    const exactDraft = { term_id: f.termId, class_section_id: f.classId, starts_on: date, ends_on: until };
    const draft = await owner.json<Draft>(root + '/drafts', 'POST', { ...command(), ...exactDraft });
    const copied = await read(draft.id);
    const linked = copied.periods.find(period => period.space_id === f.north.room)!;
    expect(linked).toBeDefined();
    const legacy: Period = { id: linked.id, weekday: linked.weekday, period_number: 1, starts_at: '09:00', ends_at: '09:45',
      subject_id: null, teacher_user_id: f.teacher.id, title: 'Recurring workshop', slot_type: 'activity', room: 'Room 101' };
    const first = { ...legacy, space_id: f.north.room };
    const save = (revision: number, period: Period) => owner.request(root + '/' + draft.id + '/save', 'POST', {
      ...command(), expected_revision: revision, starts_on: date, ends_on: until, periods: [period],
    });
    expect((await save(1, { ...first, space_id: randomUUID() })).status).toBe(400);
    expect((await save(1, legacy)).status).toBe(200);
    expect((await read(draft.id)).periods[0]).toMatchObject({ space_id: f.north.room, room: legacy.room });
    const termPath = `/api/v1/schools/${f.schoolId}/campus-term-windows/${f.termId}/${f.north.id}`;
    const window = await owner.json<CampusTermWindow>(termPath);
    await owner.json(termPath, 'PUT', { request_id: randomUUID(), expected_revision: window.revision, expected_term_revision: window.term_revision,
      override: { starts_on: dateAfter(8), ends_on: window.institution_term.ends_on } });
    const publish = (revision: number) => owner.request(root + '/' + draft.id + '/publish', 'POST', { ...command(), expected_revision: revision });
    const refused = await publish(2);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('Recurring periods at North Campus');
    expect((await save(2, { ...first, room: 'Workshop room', space_id: f.privateCampus.room })).status).toBe(200);
    const doubleBooked = await publish(3);
    expect(doubleBooked.status).toBe(409);
    expect(await doubleBooked.text()).toContain('room clash');
    expect((await save(3, { ...first, space_id: f.south.room })).status).toBe(200);
    expect((await publish(4)).status).toBe(200);
    const effective = await sql<{ space_id: string }>`SELECT space_id FROM effective_school_schedule_v4(${f.schoolId}::uuid,${date}::date)
      WHERE class_section_id=${f.classId}::uuid AND title=${first.title}`.execute(db);
    expect(effective.rows).toEqual([{ space_id: f.south.room }]);
    const reused = await owner.json<Draft>(root + '/drafts', 'POST', { ...command(), ...exactDraft, source_id: draft.id });
    expect((await read(reused.id)).periods[0]).toMatchObject({ space_id: f.south.room });
    expect(await owner.json(root + '/' + reused.id + '/save', 'POST', { ...command(), starts_on: date, ends_on: until,
      expected_revision: reused.revision, periods: [{ ...first, id: (await read(reused.id)).periods[0]!.id, space_id: null }] }))
      .toMatchObject({ revision: 2 });
    expect((await read(reused.id)).periods[0]).toMatchObject({ space_id: null });
  }, 60_000);

  it('uses the explicit room or the dated class campus for class activities and branch filters', async () => {
    const password = `Fictional-class-activity-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), learner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}`, plans = root + '/activities/plans';
    const lead = await db.selectFrom('staff_profiles').select('person_id')
      .where('school_id', '=', f.schoolId).where('user_id', '=', f.teacher.id).executeTakeFirstOrThrow();
    const day = dateAfter(7);
    const term = `${root}/campus-term-windows/${f.termId}`;
    async function restrict(campus: string) {
      const path = term + '/' + campus, source = await owner.json<CampusTermWindow>(path);
      await owner.json(path, 'PUT', { request_id: randomUUID(), expected_revision: source.revision,
        expected_term_revision: source.term_revision,
        override: { starts_on: dateAfter(8), ends_on: source.institution_term.ends_on },
      });
    }
    await restrict(f.north.id);
    const input = { idempotency_key: randomUUID(), title: 'Supplemental class teaching', purpose: 'teaching',
      timezone: 'UTC', starts_on: day, ends_on: day, recurrence: 'once', starts_at: '14:00', ends_at: '15:00',
      class_section_id: f.classId, term_id: f.termId, lead_person_id: lead.person_id, attendance_mode: 'none' };
    const obstructed = await owner.request(plans, 'POST', { ...input, idempotency_key: randomUUID(),
      space_id: f.north.room, location_kind: 'on_campus' });
    expect(obstructed.status).toBe(400);
    expect(await obstructed.text()).toContain('Class dates at North Campus');

    const draft = await owner.json<{ id: string; revision: number }>(plans, 'POST', input);
    const another = await owner.json<{ id: string; revision: number }>(plans, 'POST', {
      ...input, idempotency_key: randomUUID(), title: 'Overlapping class activity', space_id: f.privateCampus.room, location_kind: 'on_campus',
    });
    const range = `?from=${day}&until=${day}`;
    const filteredIds = async (campus: string) => (await owner.json<Page>(plans + range + '&campus_id=' + campus)).items.map(item => item.id);
    expect(await filteredIds(f.south.id)).toContain(draft.id);
    expect(await filteredIds(f.north.id)).not.toContain(draft.id);
    const published = await owner.json<{ revision: number }>(`${plans}/${draft.id}/publish`, 'POST', {
      idempotency_key: randomUUID(), expected_revision: draft.revision,
    });
    const conflict = await owner.request(`${plans}/${another.id}/publish`, 'POST', {
      idempotency_key: randomUUID(), expected_revision: another.revision,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).toContain(input.title);
    const occurrences = async (campus: string) => (await owner.json<{ items: Array<{ plan_version_id?: string; period_id: string; source: string }> }>(
      root + '/activities/occurrences' + range + '&projection_only=1&campus_id=' + campus)).items;
    const south = await occurrences(f.south.id), north = await occurrences(f.north.id);
    expect(south.filter(row => row.plan_version_id === draft.id)).toEqual([
      expect.objectContaining({ source: 'activity' }),
    ]);
    expect(south).toContainEqual(expect.objectContaining({ period_id: f.second, source: 'academic' }));
    expect(north.map(row => row.plan_version_id)).not.toContain(draft.id);
    expect(north).toContainEqual(expect.objectContaining({ period_id: f.first, source: 'academic' }));
    const effective = await sql<{ id: string; title: string }>`SELECT id,title FROM effective_school_schedule_v4(${f.schoolId}::uuid,${day}::date)
      WHERE class_section_id=${f.classId}::uuid`.execute(db);
    expect(effective.rows.map(row => row.id)).toEqual(expect.arrayContaining([f.first, f.second]));
    expect(effective.rows.map(row => row.title)).not.toContain(input.title);
    const academic = await owner.json<{ versions: Array<{ id: string }> }>('/api/v1/schedule-planning?term_id=' + f.termId);
    expect(academic.versions.map(row => row.id)).not.toContain(draft.id);
    const personal = await learner.json(`/api/v1/screens/student/timetable/week/?date=${day}&campus_id=${f.north.id}`);
    expect(JSON.stringify(personal)).toContain('Room-linked workshop');
    expect(JSON.stringify(personal)).not.toContain(input.title);

    const dayPlans = '/api/v1/day-plans';
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const daily = await owner.json<{ id: string; revision: number }>(dayPlans, 'POST', {
      ...command(), class_section_id: f.classId, date: day,
    });
    const dailyPath = `${dayPlans}/${daily.id}`;
    const readDaily = () => owner.json<{ revision: number; draft_version: number | null; published_version: number | null;
      periods: PlanPeriod[] }>(`${dailyPath}?school_id=${f.schoolId}`);
    const initial = await readDaily();
    expect(initial.periods.map(row => row.title)).toEqual(['Room-linked workshop', 'Class-campus workshop']);
    const selected = { ...initial.periods[1]!, period_number: 3, title: 'Extra class workshop', starts_at: '14:15', ends_at: '14:45' };
    const saveDaily = (revision: number, starts_at: string, ends_at: string) => owner.json<{ revision: number }>(`${dailyPath}/save`, 'POST', {
      ...command(), expected_revision: revision, notice: '', reason: 'Add a workshop slot',
      periods: [...initial.periods.map(comparable), comparable({ ...selected, starts_at, ends_at })],
    });
    const publishDaily = (revision: number) => owner.request(`${dailyPath}/publish`, 'POST', { ...command(), expected_revision: revision });
    const clashing = await saveDaily(initial.revision, '14:15', '14:45');
    const denied = await publishDaily(clashing.revision);
    expect(denied.status).toBe(409);
    expect(await denied.text()).toContain(input.title);
    expect(await readDaily()).toMatchObject({ revision: clashing.revision, draft_version: 1, published_version: null });
    const clear = await saveDaily(clashing.revision, '15:15', '15:45');
    expect((await publishDaily(clear.revision)).status).toBe(200);
    expect(await readDaily()).toMatchObject({ draft_version: null, published_version: 1 });

    await restrict(f.south.id);
    const unlocated = await owner.request(plans, 'POST', { ...input, idempotency_key: randomUUID() });
    expect(unlocated.status).toBe(400);
    expect(await unlocated.text()).toContain('Dates at South Campus');
    expect((await occurrences(f.south.id)).map(row => row.plan_version_id)).toContain(draft.id);
    expect(await owner.json(plans + '/' + draft.id)).toMatchObject({ revision: published.revision, state: 'published' });
    expect(await owner.json(plans, 'POST', { ...input, idempotency_key: randomUUID(),
      space_id: f.privateCampus.room, location_kind: 'on_campus' })).toMatchObject({ state: 'draft', space_id: f.privateCampus.room });
  }, 60_000);

  it.each([
    {
      portion: 'first_half', days: 0,
      sessions: [[-1, '23:30', '23:45', 409], [0, '06:00', '06:25', 409], [0, '06:15', '06:45', 200]],
    },
    {
      portion: 'second_half', days: 0,
      sessions: [[0, '06:15', '06:35', 409], [0, '05:45', '06:15', 200], [0, '18:15', '18:35', 200]],
    },
    {
      portion: 'full_day', days: 1,
      sessions: [[-1, '18:15', '18:35', 409], [1, '06:15', '06:45', 409], [1, '18:15', '18:35', 200]],
    },
  ] as const)('checks $portion leave against exact activity instants', async ({ portion, days, sessions }) => {
    const password = `Fictional-scheduled-leave-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    await db.updateTable('schools').set({ timezone: 'Asia/Kathmandu' }).where('id', '=', f.schoolId).execute();
    const staff = await db.selectFrom('staff_profiles').select(['id', 'person_id']).where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.teacher.id).executeTakeFirstOrThrow();
    const policy = await db.insertInto('staff_leave_policies').values({
      school_id: f.schoolId, academic_year: '2026-27', code: 'PUBLISH-LEAVE', name: 'Publication leave fixture', annual_allowance: '20',
    }).returning('id').executeTakeFirstOrThrow();
    const owner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    const path = `/api/v1/schools/${f.schoolId}/activities/plans`;
    const requested = [];
    for (const [index, [offset, starts_at, ends_at, status]] of sessions.entries()) {
      const date = dateAfter(8 + offset);
      const title = `Leave-boundary workshop ${index + 1}`;
      const draft = await owner.json<{ id: string; revision: number }>(path, 'POST', {
        idempotency_key: randomUUID(), title, purpose: 'meeting', timezone: 'UTC', starts_on: date, ends_on: date,
        recurrence: 'once', starts_at, ends_at, lead_person_id: staff.person_id, person_ids: [f.learner.personId], attendance_mode: 'none',
      });
      requested.push({ ...draft, title, status, date, starts_at });
    }
    await db.insertInto('staff_leave_requests').values({
      school_id: f.schoolId, staff_profile_id: staff.id, policy_id: policy.id, portion, starts_on: dateAfter(8),
      ends_on: dateAfter(8 + days), requested_days: days ? '2' : '0.5', reason: 'Synthetic approved leave', status: 'approved',
    }).execute();

    for (const draft of requested) {
      const published = await owner.request(`${path}/${draft.id}/publish`, 'POST', {
        idempotency_key: randomUUID(), expected_revision: draft.revision,
      });
      expect(published.status, `${portion} at ${draft.date} ${draft.starts_at} UTC`).toBe(draft.status);
      if (draft.status === 409) {
        expect(await published.text()).toContain('approved leave');
        expect(await owner.json(`${path}/${draft.id}`)).toMatchObject({ state: 'draft', revision: draft.revision });
      } else {
        expect(await published.json()).toMatchObject({ state: 'published', title: draft.title });
      }
    }
  }, 60_000);

  it('lets campus appointees manage only the reviewed campus policy and stops on revocation', async () => {
    const password = `Fictional-campus-policy-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), deputy = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await deputy.login(f.otherTeacher.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}`, staff = root + '/staff';
    const profile = await db.selectFrom('staff_profiles').select('id')
      .where('school_id', '=', f.schoolId).where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const termPath = (campus: string) => root + '/campus-term-windows/' + f.termId + '/' + campus;
    const qrPath = (campus: string) => '/api/v1/operating-rules/' + f.schoolId + '/campuses/' + campus + '/qr-attendance';
    expect(await deputy.json(root + '/campus-policy-access')).toMatchObject({ campuses: [], terms: [] });
    expect((await owner.request(staff + '/access-roles/', 'POST', {
      name: 'Invalid building policy approval', context_kind: 'building', permissions: ['schedule.campus.terms.manage'],
    })).status).toBe(400);
    const appoint = async (name: string, permission: string, campus: string, starts = dateAfter(-1)) => {
      const role = await owner.json<{ id: string }>(staff + '/access-roles/', 'POST', {
        name, context_kind: 'campus', permissions: [permission],
      });
      return owner.json<{ id: string }>(staff + '/role-assignments/', 'POST', { role_id: role.id, staff_profile_id: profile.id,
        scope_id: campus, scope_kind: 'campus', starts_on: starts });
    };
    const north = await appoint('North term review', 'schedule.campus.terms.manage', f.north.id);
    await appoint('South check-in review', 'schedule.campus.qr.manage', f.south.id);
    await appoint('Scheduled third campus term review', 'schedule.campus.terms.manage', f.privateCampus.id, dateAfter(7));
    expect(await deputy.json(root + '/campus-policy-access')).toMatchObject({
      campuses: [{ id: f.north.id, term_windows: true, qr_check_in: false }, { id: f.south.id, term_windows: false, qr_check_in: true }],
      terms: [expect.objectContaining({ id: f.termId })],
    });
    expect(await deputy.json('/api/v1/workspace/')).toMatchObject({ areas: expect.arrayContaining([
      expect.objectContaining({ key: 'timetable', surfaces: expect.arrayContaining([expect.objectContaining({
        key: 'campus-rules', href: '/areas/timetable/campus-rules',
      })]) }),
    ]) });
    expect((await deputy.request(termPath(f.south.id))).status).toBe(403);
    expect((await deputy.request(termPath(f.privateCampus.id))).status).toBe(403);
    expect((await deputy.request(qrPath(f.north.id))).status).toBe(403);
    expect((await deputy.request(root + '/institution-setup/')).status).toBe(403);
    expect((await deputy.request('/api/v1/operating-rules/' + f.schoolId + '/')).status).toBe(403);
    expect((await deputy.request('/api/v1/schedule-planning?term_id=' + f.termId)).status).toBe(403);
    const term = await deputy.json<CampusTermWindow>(termPath(f.north.id));
    const termBody = { request_id: randomUUID(), expected_revision: term.revision, expected_term_revision: term.term_revision,
      override: { starts_on: term.institution_term.starts_on, ends_on: term.institution_term.starts_on } };
    expect(await deputy.json(termPath(f.north.id), 'PUT', termBody)).toMatchObject({ revision: 1, override: termBody.override });
    const qr = await deputy.json<{ revision: number; institution_revision: number }>(qrPath(f.south.id));
    const qrBody = { request_id: randomUUID(), expected_revision: qr.revision, expected_institution_revision: qr.institution_revision,
      override: { opens_before_minutes: 12, closes_after_minutes: 16 } };
    expect(await deputy.json(qrPath(f.south.id), 'PUT', qrBody)).toMatchObject({ revision: 1, override: qrBody.override });
    expect((await deputy.request(qrPath(f.north.id), 'PUT', qrBody)).status).toBe(403);
    await owner.json(staff + `/responsibilities/${north.id}/revoke/`, 'POST', { expected_revision: 1, reason: 'Synthetic campus role ended.' });
    expect((await deputy.request(termPath(f.north.id), 'PUT', termBody)).status).toBe(403);
    expect(await deputy.json(root + '/campus-policy-access')).toMatchObject({
      campuses: [{ id: f.south.id, term_windows: false, qr_check_in: true }], terms: [],
    });
    expect(await owner.json(termPath(f.north.id))).toMatchObject({ revision: 1, override: termBody.override });
  }, 60_000);

  it('bounds a department timetable appointment to the approved staff who still belong to that department', async () => {
    const password = `Fictional-department-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), viewer = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await viewer.login(f.otherTeacher.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}`, staff = root + '/staff', chart = root + '/organization';
    const staffProfile = async (userId: string) => (await db.selectFrom('staff_profiles').select('id')
      .where('school_id', '=', f.schoolId).where('user_id', '=', userId).executeTakeFirstOrThrow()).id;
    const teacherProfile = await staffProfile(f.teacher.id), viewerProfile = await staffProfile(f.otherTeacher.id);
    const department = { id: randomUUID(), parent_id: null, kind: 'department', name: 'Mathematics',
      description: '', tone: 'teal', head_staff_id: null, member_ids: [] };
    const team = { ...department, id: randomUUID(), parent_id: department.id, kind: 'team', name: 'Teaching team', member_ids: [teacherProfile] };
    const orgBody = (revision: number, nodes: unknown[]) => ({ expected_revision: revision, request_id: randomUUID(), nodes });
    await owner.json(chart, 'PUT', orgBody(0, [department, team]));
    const role = await owner.json<{ id: string }>(staff + '/access-roles/', 'POST', {
      name: 'Mathematics timetable reviewer', context_kind: 'department', permissions: ['schedule.scope.view'],
    });
    const reviewed = await owner.json<{ timetable_role_targets: Array<{ id: string; staff_count: number; staff_fingerprint: string }> }>(staff + '/workspace/');
    const target = reviewed.timetable_role_targets.find(item => item.id === department.id)!;
    expect(target.staff_count).toBe(1);
    const assignmentBody = { role_id: role.id, staff_profile_id: viewerProfile, scope_id: department.id,
      scope_kind: 'department', starts_on: '2026-04-01', department_staff_fingerprint: target.staff_fingerprint };
    expect((await owner.request(staff + '/role-assignments/', 'POST', { ...assignmentBody, department_staff_fingerprint: '0'.repeat(64) })).status).toBe(409);
    expect((await owner.request(staff + '/role-assignments/', 'POST', { ...assignmentBody, scope_id: team.id })).status).toBe(400);
    const appointment = await owner.json<{ id: string }>(staff + '/role-assignments/', 'POST', assignmentBody);
    expect(appointment).toMatchObject({ department_id: department.id, department_staff_fingerprint: target.staff_fingerprint });
    expect(appointment).not.toHaveProperty('department_staff_ids');
    const occurrences = root + '/activities/occurrences?' + new URLSearchParams({ from: f.date, until: f.date, scope_view: '1' }).toString();
    expect(await viewer.json('/api/v1/workspace/')).toMatchObject({
      areas: expect.arrayContaining([expect.objectContaining({ key: 'timetable', surfaces: expect.arrayContaining([
        expect.objectContaining({ key: 'scope-area', scopes: expect.arrayContaining([expect.objectContaining({ kind: 'department', id: department.id })]) }),
      ]) })]),
    });
    const lessons = [
      { title: 'Room-linked workshop', participants: [], can_open_register: false },
      { title: 'Class-campus workshop', participants: [], can_open_register: false },
    ];
    expect(await viewer.json(occurrences)).toMatchObject({ total: 2, items: lessons });
    expect((await viewer.request(occurrences + '&campus_id=' + f.privateCampus.id)).status).toBe(403);
    await owner.json(chart, 'PUT', orgBody(1, [department, { ...team, member_ids: [teacherProfile, viewerProfile] }]));
    expect(await viewer.json(occurrences)).toMatchObject({ total: 2, items: lessons });
    await owner.json(chart, 'PUT', orgBody(2, [{ ...department, name: 'Mathematics and Statistics' }, { ...team, member_ids: [viewerProfile] }]));
    expect(await viewer.json(occurrences)).toMatchObject({ total: 0, items: [] });
    expect((await owner.request(chart, 'PUT', orgBody(3, []))).status).toBe(409);
    await owner.json(staff + `/responsibilities/${appointment.id}/revoke/`, 'POST', { expected_revision: 1, reason: 'End synthetic department appointment.' });
    await owner.json(chart, 'PUT', orgBody(3, []));
    expect(await owner.json(staff + '/workspace/')).toMatchObject({
      role_assignments: expect.arrayContaining([expect.objectContaining({ source_id: appointment.id, scope_label: 'Mathematics', status: 'revoked' })]),
    });
    expect((await viewer.request(occurrences)).status).toBe(403);
  }, 60_000);

  it('separates campus and building timetable appointments from personal and institution authority', async () => {
    const password = `Fictional-scoped-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), viewer = app.session(), learner = app.session();
    for (const [session, actor] of [[owner, f.owner], [viewer, f.otherTeacher], [learner, f.learner.actor]] as const) {
      await session.login(actor.username, password, f.schoolId);
    }
    const root = `/api/v1/schools/${f.schoolId}`, staff = root + '/staff';
    await db.updateTable('timetable_slots').set({ slot_type: 'class' }).where('term_id', '=', f.termId).execute();
    const building = await owner.json<{ id: string }>(root + '/institution-setup/spaces/', 'POST', {
      campus_id: f.north.id, name: 'North teaching wing', code: 'WING', kind: 'building',
    });
    await db.updateTable('campus_spaces').set({ parent_space_id: building.id }).where('id', '=', f.north.room).execute();
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const scopeRole = (context: string) => owner.json<{ id: string }>(staff + '/access-roles/', 'POST', {
      name: `Scoped timetable ${context}`, context_kind: context, permissions: ['schedule.scope.view'],
    });
    const campus = await scopeRole('campus'), room = await scopeRole('building');
    const assign = (roleId: string, kind: string, scopeId: string) => ({
      role_id: roleId, staff_profile_id: profile.id, scope_kind: kind, scope_id: scopeId, starts_on: '2026-04-01',
    });
    const occurrences = root + '/activities/occurrences?' + new URLSearchParams({ from: f.date, until: f.date, scope_view: '1' }).toString();
    expect((await viewer.request(occurrences)).status).toBe(403);
    expect((await owner.request(staff + '/role-assignments/', 'POST', assign(campus.id, 'building', building.id))).status).toBe(400);
    expect((await owner.request(staff + '/role-assignments/', 'POST', assign(room.id, 'building', f.north.room))).status).toBe(400);
    expect((await viewer.request(staff + '/role-assignments/', 'POST', assign(campus.id, 'campus', f.north.id))).status).toBe(403);
    const reviewed = { ...assign(campus.id, 'campus', f.north.id), expected_role_revision:1 };
    expect(await owner.json(staff + '/access-roles/' + campus.id + '/', 'PATCH', {
      name:'Scoped timetable reviewer', context_kind:'campus', permissions:['schedule.scope.view'],
      expected_revision:1, expected_assignment_count:0,
    })).toMatchObject({revision:2});
    const stale = await owner.request(staff + '/role-assignments/', 'POST', reviewed);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({error:{code:'staff.role_assignment_review_stale',
      fields:{role_id:campus.id,expected_role_revision:1}}});
    expect((await viewer.request(occurrences)).status).toBe(403);
    const north = await owner.json<{id:string;role_revision:number}>(staff + '/role-assignments/', 'POST',
      {...reviewed,expected_role_revision:2});
    expect(north.role_revision).toBe(2);
    expect(await viewer.json('/api/v1/workspace/')).toMatchObject({
      areas: expect.arrayContaining([expect.objectContaining({ key: 'timetable', surfaces: expect.arrayContaining([
        expect.objectContaining({ key: 'scope-area', scopes: expect.arrayContaining([expect.objectContaining({ kind: 'campus', id: f.north.id })]) }),
      ]) })]),
    });
    const view = await viewer.json<{ items: Array<Record<string, unknown>> }>(occurrences);
    expect(view).toMatchObject({ scope_view: true, total: 1, campuses: [{ id: f.north.id, name: f.north.name }],
      items: [{ title: 'Room-linked workshop', campus_name: 'North Campus', participants: [], can_open_register: false }] });
    for (const item of view.items) {
      expect(item).not.toHaveProperty('source_href');
      expect(item).not.toHaveProperty('context_ref');
      expect(item).not.toHaveProperty('location_url');
    }
    expect((await viewer.request(occurrences + '&campus_id=' + f.south.id)).status).toBe(403);
    expect((await viewer.request('/api/v1/schedule-planning?term_id=' + f.termId)).status).toBe(403);
    expect((await learner.request(occurrences)).status).toBe(403);
    await owner.json(staff + `/responsibilities/${north.id}/revoke/`, 'POST', { expected_revision: 1, reason: 'Synthetic campus assignment ended.' });
    expect((await viewer.request(occurrences)).status).toBe(403);
    await owner.json(staff + '/role-assignments/', 'POST', assign(room.id, 'building', building.id));
    expect(await viewer.json(occurrences)).toMatchObject({ total: 1, items: [{ title: 'Room-linked workshop' }] });
    await db.updateTable('campus_spaces').set({ parent_space_id: null }).where('id', '=', f.north.room).execute();
    expect(await viewer.json(occurrences)).toMatchObject({ total: 0, items: [] });
  }, 60_000);

  it('projects campus labels from authorized assignments and rows, and filters teaching summaries', async () => {
    const password = `Fictional-readers-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const teacher = app.session(), learner = app.session(), guardian = app.session();
    for (const [session, actor] of [[teacher, f.teacher], [learner, f.learner.actor], [guardian, f.guardian]] as const) {
      await session.login(actor.username, password, f.schoolId);
    }
    const day = `/api/v1/day-plans/teacher?school_id=${f.schoolId}&date=${f.date}`;
    const summary = `/api/v1/day-plans/teacher/summary?school_id=${f.schoolId}&start=${f.date}&end=${f.date}`;
    const periods = [
      { id: f.first, campus_id: f.north.id, campus_name: f.north.name },
      { id: f.second, campus_id: f.south.id, campus_name: f.south.name },
    ];
    const campuses = [{ id: f.north.id, name: f.north.name }, { id: f.south.id, name: f.south.name }];
    expect(await teacher.json(day)).toMatchObject({ campuses, periods });
    expect(await teacher.json(summary)).toMatchObject({ campus_id: null, campuses, totals: { periods: 2 } });
    expect(await teacher.json(summary + '&campus_id=' + f.north.id)).toMatchObject({ campus_id: f.north.id, campuses, totals: { periods: 1 } });
    expect(await teacher.json(summary + '&campus_id=' + f.privateCampus.id)).toMatchObject({ campuses, totals: { periods: 0 } });
    expect((await learner.request(day)).status).toBe(403);
    for (const [session, path] of [[learner, `student/timetable/week/?date=${f.date}`],
      [guardian, `parent/timetable/week/?date=${f.date}&student_id=${f.learner.id}`]] as const) {
      expect(await session.json('/api/v1/screens/' + path)).toMatchObject({ student: { id: f.learner.id }, campuses, days: [{ periods }] });
    }
    expect((await guardian.request(`/api/v1/screens/parent/timetable/week/?date=${f.date}&student_id=${f.secondLearner.id}`)).status).toBe(404);

    type FamilyWork = { revision:string; context:{scope_label:string|null} };
    const leave = await learner.json<{id:string;class_name:string}>('/api/v1/leave-requests/','POST',{
      student_id:f.learner.id,category:'personal',starts_on:f.date,ends_on:f.date,reason:'Synthetic schedule commitment.',
    });
    expect(leave.class_name).toBe('Class 7 A');
    const before = await guardian.json<FamilyWork>('/api/v1/workspace/');
    expect(before.context.scope_label).toBe('Class 7 A');
    await db.updateTable('class_sections').set({cohort_kind:'coaching_batch',grade:'JEE Dropper',section:'Batch A'})
      .where('school_id','=',f.schoolId).where('id','=',f.classId).execute();
    const after = await guardian.json<FamilyWork>('/api/v1/workspace/');
    expect(after.context.scope_label).toBe('JEE Dropper Batch A');
    expect(after.revision).not.toBe(before.revision);
    expect((await learner.json<FamilyWork>('/api/v1/workspace/')).context.scope_label).toBe('JEE Dropper Batch A');
    expect(await guardian.json('/api/v1/leave-requests/'+leave.id+'/')).toMatchObject({
      id:leave.id,class_name:'JEE Dropper Batch A',student:{id:f.learner.id,class_name:'JEE Dropper Batch A'},
    });
    expect(await guardian.json(`/api/v1/screens/parent/timetable/week/?date=${f.date}&student_id=${f.learner.id}`)).toMatchObject({
      student:{id:f.learner.id}, campuses, days:[{periods}],
    });
  }, 60_000);

  it('filters real plans and totals by linked location or dated academic home campus', async () => {
    const f = await createLearningOfferingFixture(db), password = `Fictional-timetable-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.learner.actor.id]).execute();
    const owner = app.session(), member = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await member.login(f.learner.actor.email, password, f.schoolId);
    const base = `/api/v1/schools/${f.schoolId}`, setup = `${base}/institution-setup`, plans = `${base}/activities/plans`;

    async function branch(name: string, code: string) {
      const campus = await owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', { name, code, campus_type: 'branch', timezone: 'Asia/Kolkata' });
      const room = await owner.json<{ id: string }>(`${setup}/spaces/`, 'POST', { campus_id: campus.id, name: 'Room 101', code: 'ROOM', kind: 'classroom' });
      return { campus, room };
    }

    const north = await branch('North Campus', 'NORTH'), south = await branch('South Campus', 'SOUTH');
    const foreign = await createLearningOfferingFixture(db);
    const foreignCampus = await db.insertInto('institution_campuses').values({
      school_id: foreign.schoolId, name: 'Private other institution', code: 'FOREIGN', campus_type: 'branch',
      created_by: foreign.owner.id, updated_by: foreign.owner.id, timezone: 'UTC',
    }).returning('id').executeTakeFirstOrThrow();
    const starts = dateAfter(7), move = dateAfter(17), ends = dateAfter(25);
    const academicYear = `${starts.slice(0,4)}–${String(Number(starts.slice(0,4)) + 1).slice(-2)}`;
    const term = await db.insertInto('academic_terms').values({
      school_id: f.schoolId, academic_year: academicYear, name: 'Fixture term', starts_on: starts, ends_on: ends, attendance_threshold: '75',
    }).returning('id').executeTakeFirstOrThrow();
    const section = await db.insertInto('class_sections').values({
      school_id: f.schoolId, academic_year: academicYear, grade: '9', section: 'A',
    }).returning('id').executeTakeFirstOrThrow();
    const placeClass = (campusId: string, effectiveFrom: string, revision: number | null) => owner.json(
      `${setup}/classes/${section.id}/location/`, 'PATCH',
      { campus_id: campusId, effective_from: effectiveFrom, expected_current_revision: revision },
    );
    await placeClass(north.campus.id, starts, null);
    await placeClass(south.campus.id, move, 1);
    const unplaced = await db.insertInto('class_sections').values({
      school_id: f.schoolId, academic_year: academicYear, grade: '10', section: 'Unplaced',
    }).returning('id').executeTakeFirstOrThrow();
    const recurring = `/api/v1/schedule-planning?term_id=${term.id}`;
    const daily = (date: string) => `/api/v1/day-plans/options?school_id=${f.schoolId}&date=${date}`;
    expect(await owner.json(recurring)).toMatchObject({
      class_campus_date: starts, campuses: [{ id: north.campus.id }, { id: south.campus.id }],
      classes: expect.arrayContaining([{ id: section.id, name: 'Class 9 A', campus_id: north.campus.id },
        { id: unplaced.id, campus_id: null }].map(row => expect.objectContaining(row))),
    });
    for (const [date, campusId] of [[starts, north.campus.id], [move, south.campus.id]]) {
      expect(await owner.json(daily(date!))).toMatchObject({ class_campus_date: date,
        campuses: [{ id: north.campus.id }, { id: south.campus.id }],
        classes: expect.arrayContaining([expect.objectContaining({ id: section.id, campus_id: campusId })]),
      });
    }
    expect((await member.request(recurring)).status).toBe(403);
    expect((await member.request(daily(starts))).status).toBe(403);
    const academic = await owner.json<{ id: string }>('/api/v1/schedule-planning/drafts', 'POST', {
      school_id: f.schoolId, idempotency_key: randomUUID(), starts_on: starts, ends_on: ends, class_section_id: section.id, term_id: term.id,
    });
    const activity = (title: string, start: string, end: string, personId: string, place?: string) => owner.json<Plan>(plans, 'POST', {
      idempotency_key: randomUUID(), title, purpose: 'meeting', timezone: 'UTC',
      starts_on: starts, recurrence: 'once', starts_at: start, ends_at: end,
      person_ids: [personId], space_id: place ?? null, location_kind: place ? 'on_campus' : 'online',
      ...(place ? {} : { location_label: 'Online fixture call' }),
    });
    const northPlan = await activity('North workshop', '09:00', '10:00', f.learner.id, north.room.id);
    const southPlan = await activity('South workshop', '10:00', '11:00', f.secondLearner.id, south.room.id);
    const remote = await activity('Online workshop', '11:00', '12:00', f.learner.id);
    const query = (from: string, until: string, campusId?: string, page = 1) =>
      `${plans}?${new URLSearchParams({ from, until, page: String(page), ...(campusId ? { campus_id: campusId } : {}) }).toString()}`;
    const early = dateAfter(13);
    const baseView = await owner.json<Page>(query(starts, early));
    expect(baseView.total).toBe(4);
    expect(baseView.items.map(p => p.id).sort()).toEqual([northPlan.id, southPlan.id, remote.id, academic.id].sort());
    expect(baseView.campuses.map(campus => campus.id)).toEqual([north.campus.id, south.campus.id]);
    const northView = await owner.json<Page>(query(starts, early, north.campus.id));
    expect(northView.total).toBe(2);
    expect(northView.items.map(p => p.id).sort()).toEqual([northPlan.id, academic.id].sort());
    expect(await owner.json<Page>(query(starts, early, south.campus.id))).toMatchObject({
      total: 1, items: [{ id: southPlan.id }],
    });
    expect(await owner.json<Page>(query(starts, early, north.campus.id, 2))).toMatchObject({ total: 2, items: [] });
    expect(await owner.json<Page>(query(move, ends, south.campus.id))).toMatchObject({
      total: 1, items: [{ id: academic.id, source: 'academic' }],
    });
    expect(await owner.json<Page>(query(move, ends, north.campus.id))).toMatchObject({ total: 0, items: [] });
    expect((await owner.request(query(starts, early, foreignCampus.id))).status).toBe(422);
    expect((await member.request(query(starts, early, south.campus.id))).status).toBe(403);
    expect((await app.session().request(query(starts, early))).status).toBe(401);

    for (const draft of [northPlan, southPlan, remote]) {
      await owner.json(`${plans}/${draft.id}/publish`, 'POST', { idempotency_key: randomUUID(), expected_revision: 1 });
    }
    await owner.json(`/api/v1/schedule-planning/${academic.id}/save`, 'POST', {
      school_id: f.schoolId, idempotency_key: randomUUID(), expected_revision: 1, starts_on: starts, ends_on: ends,
      periods: [{
        id: randomUUID(), weekday: new Date(starts + 'T12:00:00Z').getUTCDay() || 7, period_number: 1,
        starts_at: '12:00', ends_at: '13:00', subject_id: null, teacher_user_id: null,
        title: 'Class activity without an explicit room', slot_type: 'activity', room: '',
      }],
    });
    await owner.json(`/api/v1/schedule-planning/${academic.id}/publish`, 'POST', {
      school_id: f.schoolId, idempotency_key: randomUUID(), expected_revision: 2,
    });
    const occurrences = (date: string, campusId?: string, page = 1) =>
      `${base}/activities/occurrences?${new URLSearchParams({
        from: date, until: date, state: 'expected', projection_only: '1', campus_view: '1', page: String(page),
        ...(campusId ? { campus_id: campusId } : {}),
      }).toString()}`;
    expect(await owner.json(occurrences(starts))).toMatchObject({ total: 4, campus_id: null });
    expect(await owner.json(occurrences(starts, north.campus.id))).toMatchObject({
      total: 2, items: [
        { title: 'Class activity without an explicit room', campus_name: 'North Campus', timezone: 'Asia/Kolkata',
          starts_at: `${starts}T06:30:00.000Z` },
        { title: 'North workshop', campus_name: 'North Campus', space_label: 'Room 101', timezone: 'UTC',
          starts_at: `${starts}T09:00:00.000Z` },
      ],
    });
    expect(await owner.json(occurrences(starts, north.campus.id, 2))).toMatchObject({ total: 2, items: [] });
    expect(await owner.json(occurrences(starts, south.campus.id))).toMatchObject({
      total: 1, items: [{ title: 'South workshop', campus_name: 'South Campus', space_label: 'Room 101' }],
    });
    expect(await owner.json(occurrences(dateAfter(21), south.campus.id))).toMatchObject({
      total: 1, items: [{ title: 'Class activity without an explicit room', campus_name: 'South Campus' }],
    });
    expect(await member.json(occurrences(starts))).toMatchObject({
      total: 2, campuses: [{ id: north.campus.id }], items: [{ title: 'North workshop' }, { title: 'Online workshop' }],
    });
    expect(await member.json(occurrences(starts, south.campus.id))).toMatchObject({ total: 0, items: [], campuses: [{ id: north.campus.id }] });
    expect((await owner.request(occurrences(starts, foreignCampus.id))).status).toBe(422);
  }, 60_000);
});
