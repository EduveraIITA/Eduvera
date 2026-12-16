import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import type { Database } from '../src/database/types.js';
import { AccessRolesService } from '../src/roles/access-roles.service.js';
import { hasScopedSchoolPermission } from '../src/roles/authorization.js';
import { classPracticeServices } from './class-practice.test-support.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const target = process.env.CAMPUS_INSIGHTS_SIMULATION_TEST_TARGET_URL;
const enabled = process.env.TEST_DATABASE_ISOLATED === 'true' && Boolean(target);
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/campus_insights_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({pool: new Pool({connectionString: source, max: 3})}) }) as DatabaseService;
afterAll(() => db.destroy());

describe.runIf(enabled)('Campus insights in captured worlds', () => {
  it('projects only a branch-appointed aggregate without changing source and sibling authority', async () => {
    const f = await createTimetableCampusReadersFixture(db, 'isolated-fixture-only');
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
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
          virtual_now: now, source_snapshot_ref: `sha256:${snapshot.content_hash}`, manifest_ref: 'campus-insights-world-test', checked_at: now });
        return { database, run: <T>(work: () => Promise<T>) => executionEnvironmentStorage.run(selected, work) };
      };
      const world = await open(), sibling = await open();
      const analytics = (connection: DatabaseService) => new AnalyticsService(connection, classPracticeServices(connection).school);
      const read = (connection: DatabaseService, campusId = f.south.id) => analytics(connection).overview(f.otherTeacher, f.schoolId, 'campus', { campus_id: campusId });
      const periods = (connection: DatabaseService) => analytics(connection).teachingPeriods(f.otherTeacher, f.schoolId, 'campus', { campus_id:f.south.id });
      const namedPeriodId = randomUUID();
      const readNamed = (connection: DatabaseService) => analytics(connection).overview(f.owner, f.schoolId, 'principal',
        { campus_id:f.south.id, teaching_period_id:namedPeriodId });
      const canOperateGate = (connection: DatabaseService) =>
        hasScopedSchoolPermission(connection, f.otherTeacher.id, f.schoolId, 'gate.manage', 'institution', f.schoolId);
      await world.run(async () => {
        await expect(read(world.database)).rejects.toThrow('current appointment');
        const roles = new AccessRolesService(world.database);
        const preset = roles.options().operational_presets.find(item => item.code === 'gate_security')!;
        const draft = await roles.save(f.owner, f.schoolId, { name: preset.name, context_kind: preset.context_kind, permissions: preset.permissions });
        expect(await canOperateGate(world.database)).toBe(false);
        expect(await roles.assign(f.owner, f.schoolId, { role_id: draft.id, staff_profile_id: profile.id,
          expected_role_revision: draft.revision, starts_on: f.date })).toMatchObject({ status: 'active' });
        expect(await canOperateGate(world.database)).toBe(true);
        expect(await hasScopedSchoolPermission(world.database, f.otherTeacher.id, f.schoolId, 'departure.manage', 'institution', f.schoolId)).toBe(false);
        const role = await roles.save(f.owner, f.schoolId, { name: 'Rehearsal branch lead', context_kind: 'campus', permissions: ['insights.campus.view'] });
        const appointment = { role_id: role.id, staff_profile_id: profile.id,
          scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date, expected_role_revision: role.revision };
        await roles.save(f.owner, f.schoolId, { name:'Rehearsal branch insights', context_kind:'campus',
          permissions:['insights.campus.view'], expected_revision:role.revision, expected_assignment_count:0 }, role.id);
        await expect(roles.assign(f.owner,f.schoolId,appointment)).rejects.toThrow('role changed');
        await expect(read(world.database)).rejects.toThrow('current appointment');
        expect(await roles.assign(f.owner,f.schoolId,{ ...appointment, expected_role_revision:role.revision+1 }))
          .toMatchObject({campus_id:f.south.id,role_revision:role.revision+1});
        expect(await read(world.database)).toMatchObject({ portal: 'campus', campus_id: f.south.id, classes: [{ id: f.classId }],
          institution: { students: 2, classes: [{ id: f.classId }] }, student: null, selected_student: null });
        await expect(read(world.database, f.north.id)).rejects.toThrow('current appointment');
        const calendar = await world.database.insertInto('academic_calendars').values({ school_id:f.schoolId, name:'Rehearsal calendar' })
          .returning('id').executeTakeFirstOrThrow();
        const term = await world.database.selectFrom('academic_terms').select(['name','academic_year','starts_on','ends_on','attendance_threshold'])
          .where('id','=',f.termId).executeTakeFirstOrThrow();
        await world.database.insertInto('academic_terms').values({ ...term, id:namedPeriodId, school_id:f.schoolId, calendar_id:calendar.id }).execute();
        const section = await world.database.insertInto('class_sections').values({
          school_id:f.schoolId, grade:'7', section:'A', academic_year:term.academic_year, calendar_id:calendar.id,
        }).returning('id').executeTakeFirstOrThrow();
        await world.database.insertInto('class_campus_placements').values({
          school_id:f.schoolId, campus_id:f.south.id, class_section_id:section.id, assigned_by:f.owner.id, effective_from:f.date,
        }).execute();
        expect((await periods(world.database)).teaching_periods.map(item=>item.id)).toEqual([f.termId,namedPeriodId]);
        expect(await analytics(world.database).overview(f.otherTeacher,f.schoolId,'campus',{campus_id:f.south.id,teaching_period_id:namedPeriodId}))
          .toMatchObject({ term:{id:namedPeriodId}, classes:[{id:section.id}], institution:{classes:[{id:section.id}]} });
        expect((await readNamed(world.database)).term.id).toBe(namedPeriodId);

      });
      await expect(readNamed(db)).rejects.toThrow('teaching period is unavailable');
      await sibling.run(() => expect(readNamed(sibling.database)).rejects.toThrow('teaching period is unavailable'));
      await expect(periods(db)).rejects.toThrow('current appointment');
      await expect(read(db)).rejects.toThrow('current appointment');
      expect(await canOperateGate(db)).toBe(false);
      await sibling.run(() => expect(read(sibling.database)).rejects.toThrow('current appointment'));
      await sibling.run(async () => expect(await canOperateGate(sibling.database)).toBe(false));
    } finally {
      await Promise.all(opened.map(connection => connection.destroy()));
      await store.pool.end();
    }
  }, 120000);
});
