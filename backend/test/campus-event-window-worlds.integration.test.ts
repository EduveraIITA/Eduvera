import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { CampusEventsService } from '../src/campus-events/campus-events.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { createLiveExecutionEnvironment } from '../src/campus-model-core/execution-environment.runtime.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { OperatingRulesController } from '../src/operating-rules/operating-rules.module.js';
import { eventSessionWindow } from '../src/operating-rules/campus-event-attendance-window.js';
import { resolveEventObservationPolicy } from '../src/operating-rules/campus-event-observation-window.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { RequestsService } from '../src/requests/requests.service.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import type { Database } from '../src/database/types.js';
import { AccessRolesService } from '../src/roles/access-roles.service.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';
import { ownedParticipationTestServices } from './owned-participation.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const target = process.env.CAMPUS_EVENT_WINDOW_SIMULATION_TEST_TARGET_URL;
const enabled = process.env.TEST_DATABASE_ISOLATED === 'true' && Boolean(target);
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/campus_event_window_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({pool: new Pool({connectionString: source, max: 3})}) }) as DatabaseService;
afterAll(() => db.destroy());

describe.runIf(enabled)('Campus event attendance windows in captured worlds', () => {
  it('applies edits and replay only to the selected branch', async () => {
    const f = await createTimetableCampusReadersFixture(db, 'isolated-fixture-only');
    await db.updateTable('institution_campuses').set({ timezone: 'Pacific/Honolulu' }).where('id', '=', f.south.id).execute();
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const event = (await sql<{ id: string }>`INSERT INTO campus_events
      (school_id,event_type,title,starts_at,ends_at,audience_mode,participation_requirement,created_by,space_id)
      VALUES(${f.schoolId}::uuid,'workshop','Synthetic event',now(),now()+interval '3 hours','school','mandatory',
        ${f.owner.id}::uuid,${f.south.room}::uuid) RETURNING id`.execute(db)).rows[0]!;
    const session = (await sql<{ id: string }>`INSERT INTO campus_event_sessions
      (school_id,event_id,title,session_type,starts_at,ends_at,attendance_mode,use_event_space)
      VALUES(${f.schoolId}::uuid,${event.id}::uuid,'Synthetic session','activity',now(),now()+interval '1 hour','check_in',true)
      RETURNING id`.execute(db)).rows[0]!;
    const now = new Date().toISOString(), store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3);
    const opened: DatabaseService[] = [];
    try {
      const snapshot = await store.capture(f.schoolId, now);
      const open = async () => {
        const run = randomUUID(), scenario = randomUUID(), namespace = `scenario:${scenario}:run:${run}` as const;
        const branch = await createSimulationBranch(store.pool, snapshot, { run_id: run, school_id: f.schoolId, scenario_id: scenario, namespace_id: namespace });
        const driver = new SimulationBranchDriver(store.pool, branch, snapshot), compiler = new PostgresDialect({ pool: store.pool });
        const database = new Kysely<Database>({ dialect: {
          createDriver: () => driver, createAdapter: () => compiler.createAdapter(),
          createQueryCompiler: () => compiler.createQueryCompiler(), createIntrospector: c => compiler.createIntrospector(c),
        } }) as DatabaseService;
        opened.push(database);
        const selected = simulationRequestEnvironment({ institution_id: f.schoolId, scenario_id: scenario, run_id: run,
          virtual_now: now, source_snapshot_ref: `sha256:${snapshot.content_hash}`, manifest_ref: 'campus-event-window-world-test', checked_at: now });
        return { database, namespace, run: <T>(work: () => Promise<T>) => executionEnvironmentStorage.run(selected, work) };
      };
      const world = await open(), sibling = await open();
      const effective = (connection: DatabaseService) => eventSessionWindow(connection, f.schoolId, event.id, session.id);
      const registerTasks = async (connection: DatabaseService, namespace: string, campusId: string) => {
        const requests = new RequestsService(connection, undefined, new ExecutionDataPlaneScope());
        const items = await requests.workspaceItems(f.teacher, { school_id: f.schoolId, environment_namespace_id: namespace,
          recorded_at: now, school_name: 'Synthetic campus', timezone: 'UTC', work_campus_id: campusId,
          membership_roles: ['staff'], relationships: [], assignments: [] });
        return items.filter(item => item.kind === 'event_session_register');
      };
      const branchRegisterId = await world.run(async () => {
        const roles = new AccessRolesService(world.database);
        const controller = new OperatingRulesController(world.database);
        const request = { authUser: f.otherTeacher } as AuthenticatedRequest;
        await expect(controller.getCampusEventWindow(request, f.schoolId, f.south.id)).rejects.toThrow('current appointment');
        const role = await roles.save(f.owner, f.schoolId, { name: 'Rehearsal branch lead', context_kind: 'campus',
          permissions: ['events.campus.attendance_window.manage'] });
        await roles.assign(f.owner, f.schoolId, { role_id: role.id, staff_profile_id: profile.id,
          scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date });
        const current = await controller.getCampusEventWindow(request, f.schoolId, f.south.id);
        request.body = { request_id: randomUUID(), expected_revision: current.revision,
          expected_institution_revision: current.institution_revision,
          override: { event_entry_hours_before: 7, event_staff_hours_after: 60 } };
        const saved = await controller.putCampusEventWindow(request, f.schoolId, f.south.id);
        expect(await controller.putCampusEventWindow(request, f.schoolId, f.south.id)).toEqual(saved);
        expect(await effective(world.database)).toMatchObject({ campus_id: f.south.id, time_zone: 'Pacific/Honolulu', campus_revision: 1,
          event_entry_hours_before: 7, event_staff_hours_after: 60 });
        await expect(controller.putCampusEventWindow(request, f.schoolId, f.north.id)).rejects.toThrow('current appointment');
        await expect(controller.getCampusObservationWindow(request, f.schoolId, f.south.id)).rejects.toThrow('current appointment');
        const observationRole = await roles.save(f.owner, f.schoolId, { name: 'Rehearsal observation lead',
          context_kind: 'campus', permissions: ['events.campus.observation_window.manage'] });
        await roles.assign(f.owner, f.schoolId, { role_id: observationRole.id, staff_profile_id: profile.id,
          scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date });
        const beforeObservation = await controller.getCampusObservationWindow(request, f.schoolId, f.south.id);
        request.body = { request_id: randomUUID(), expected_revision: beforeObservation.revision,
          expected_institution_revision: beforeObservation.institution_revision,
          override: { observation_hours_before: 0, observation_hours_after: 1 } };
        const observation = await controller.putCampusObservationWindow(request, f.schoolId, f.south.id);
        expect(await controller.putCampusObservationWindow(request, f.schoolId, f.south.id)).toEqual(observation);
        await expect(controller.getCampusObservationWindow(request, f.schoolId, f.north.id)).rejects.toThrow('current appointment');
        expect(await resolveEventObservationPolicy(world.database, f.schoolId, f.south.id)).toMatchObject({
          campus_revision: 1, observation_hours_before: 0, observation_hours_after: 1,
        });
        const services = ownedParticipationTestServices(world.database);
        const events = new CampusEventsService(world.database, new SchoolEventService(world.database, services.core), services.bridge,
          services.authorities, services.core, services.footprints, services.planning);
        const eventRequest = { authUser: f.owner, requestId: randomUUID(), headers: {} } as AuthenticatedRequest;
        const starts_at = new Date(Date.parse(now) + 15 * 60_000).toISOString();
        const ends_at = new Date(Date.parse(now) + 75 * 60_000).toISOString();
        const draft = await events.create(eventRequest, {
          school_id: f.schoolId, idempotency_key: randomUUID(), event_type: 'workshop', title: 'World-only campus register',
          space_id: f.south.room, starts_at, ends_at, audience: { mode: 'students', student_ids: [f.learner.id] },
          participation_requirement: 'mandatory', requires_rsvp: false, requires_guardian_consent: false, payment_required: false,
          sessions: [{ title: 'Synthetic session', session_type: 'activity', starts_at, ends_at, attendance_mode: 'check_in', use_event_space: true }],
          staff: [{ user_id: f.teacher.id, role: 'attendance_taker' }],
        });
        const published = await events.publish(eventRequest, draft.id, {
          school_id: f.schoolId, expected_revision: draft.revision, idempotency_key: randomUUID(),
        }) as typeof draft;
        const registerId = published.sessions[0]!.id;
        expect(await registerTasks(world.database, world.namespace, f.south.id)).toContainEqual(expect.objectContaining({
          source_id: registerId, subject_label: 'South Campus › Room 101',
        }));
        expect(await registerTasks(world.database, world.namespace, f.north.id)).not.toContainEqual(expect.objectContaining({ source_id: registerId }));
        return registerId;
      });
      expect(await registerTasks(db, `live:${f.schoolId}`, f.south.id)).not.toContainEqual(expect.objectContaining({ source_id: branchRegisterId }));
      const defaultWindow = { campus_id: f.south.id, time_zone: 'Pacific/Honolulu', campus_revision: null, event_entry_hours_before: 2, event_staff_hours_after: 24 };
      expect(await effective(db)).toMatchObject(defaultWindow);
      const inherited = { campus_revision: null, observation_hours_before: 2, observation_hours_after: 4 };
      expect(await resolveEventObservationPolicy(db, f.schoolId, f.south.id)).toMatchObject(inherited);
      await sibling.run(async () => {
        await expect(new OperatingRulesController(sibling.database).getCampusObservationWindow(
          { authUser: f.otherTeacher } as AuthenticatedRequest, f.schoolId, f.south.id,
        )).rejects.toThrow('current appointment');
        expect(await effective(sibling.database)).toMatchObject(defaultWindow);
        expect(await registerTasks(sibling.database, sibling.namespace, f.south.id)).not.toContainEqual(expect.objectContaining({ source_id: branchRegisterId }));
        expect(await resolveEventObservationPolicy(sibling.database, f.schoolId, f.south.id)).toMatchObject(inherited);
      });
    } finally {
      await Promise.all(opened.map(connection => connection.destroy()));
      await store.pool.end();
    }
  }, 120000);
});

describe.runIf(enabled)('Verified staff event register cutoff with isolated data', () => {
  it('accepts a complete register at the final instant, refuses the next millisecond and replays the accepted lock', async () => {
    const fixture = await createTimetableCampusReadersFixture(db, 'isolated-fixture-only');
    const { schoolId, owner, teacher, learner, south } = fixture;
    const services = ownedParticipationTestServices(db);
    const events = new CampusEventsService(db, new SchoolEventService(db, services.core), services.bridge,
      services.authorities, services.core, services.footprints, services.planning);
    const controller = new OperatingRulesController(db);
    const httpRequest = (user: AuthUser) => ({ authUser: user, requestId: randomUUID(), headers: {} }) as AuthenticatedRequest;
    const starts = Date.now() + 4 * 3600_000;
    const instant = (time: number) => new Date(time).toISOString();
    let currentTime = Date.now();
    const clock = { now: () => new Date(currentTime), nowIso: () => instant(currentTime) };
    const environment = createLiveExecutionEnvironment({ institution_id: schoolId, clock });

    await executionEnvironmentStorage.run(environment, async () => {
      const rule = await controller.getCampusEventWindow(httpRequest(owner), schoolId, south.id);
      const request = httpRequest(owner);
      request.body = { expected_revision: rule.revision, expected_institution_revision: rule.institution_revision,
        request_id: randomUUID(), override: { event_entry_hours_before: 2, event_staff_hours_after: 1 } };
      await controller.putCampusEventWindow(request, schoolId, south.id);

      const ends = [starts + 3600_000, starts + 7200_000];
      const draft = await events.create(httpRequest(owner), {
        school_id: schoolId, idempotency_key: randomUUID(), event_type: 'workshop', title: 'Register closing boundary',
        space_id: south.room, starts_at: instant(starts), ends_at: instant(ends[1]!),
        audience: { mode: 'students', student_ids: [learner.id] },
        participation_requirement: 'mandatory', requires_rsvp: false, requires_guardian_consent: false, payment_required: false,
        sessions: ends.map((end, index) => ({ title: 'Synthetic register ' + (index + 1), session_type: 'activity',
          starts_at: instant(end - 3600_000), ends_at: instant(end), attendance_mode: 'check_in', use_event_space: true })),
        staff: [{ user_id: teacher.id, role: 'attendance_taker' }],
      });
      const event = await events.publish(httpRequest(owner), draft.id, {
        school_id: schoolId, expected_revision: draft.revision, idempotency_key: randomUUID(),
      }) as typeof draft;
      const [first, second] = event.sessions;
      if (!first || !second) throw new Error('The synthetic event needs two registers.');
      const submit = (session: typeof first) => events.attendance(httpRequest(teacher), event.id, session.id, {
        school_id: schoolId, expected_revision: session.revision, idempotency_key: randomUUID(),
        records: [{ student_id: learner.id, status: 'excused', observed_at: null, note: 'Synthetic excusal' }],
      });
      currentTime = starts + 1;
      const readyFirst = await submit(first);
      const readySecond = await submit(second);
      expect(readyFirst.rows).toContainEqual(expect.objectContaining({ student_id: learner.id, attendance_status: 'excused' }));
      const close = (expected_revision: number) => ({ school_id: schoolId, expected_revision, idempotency_key: randomUUID(),
        reason: 'Reviewed exact synthetic register' });
      const accepted = close(readyFirst.session.revision);
      const rejected = close(readySecond.session.revision);
      currentTime = ends[0]! + 3600_000;
      const atCutoff = await events.roster(teacher, event.id, first.id, schoolId);
      expect(atCutoff.permissions.can_lock).toBe(true);
      const locked = await events.lock(httpRequest(teacher), event.id, first.id, accepted);
      expect(locked.session.state).toBe('locked');

      currentTime = ends[1]! + 3600_000 + 1;
      const outside = await events.roster(teacher, event.id, second.id, schoolId);
      expect(outside.permissions).toMatchObject({ can_lock: false, lock_disabled_reason: 'lock_window_closed' });
      await expect(events.lock(httpRequest(teacher), event.id, second.id, rejected)).rejects.toThrow('lock_window_closed');
      const untouched = await events.roster(teacher, event.id, second.id, schoolId);
      expect(untouched.session).toMatchObject({ state: 'open', revision: readySecond.session.revision });
      const replay = await events.lock(httpRequest(teacher), event.id, first.id, accepted);
      expect(replay.session).toEqual(locked.session);
    });
  }, 45_000);
});
