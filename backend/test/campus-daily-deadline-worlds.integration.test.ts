import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { RequestsService } from '../src/requests/requests.service.js';
import { WorkspaceRepository } from '../src/workspace/workspace.repository.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import { ownedParticipationTestServices } from './owned-participation.test-support.js';
import { attendanceTaskPlaces } from '../src/attendance/attendance-work-place.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { attendanceWorkspace } from '../src/attendance/attendance-workspace.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { OperatingRulesController } from '../src/operating-rules/operating-rules.module.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import type { Database } from '../src/database/types.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const target = process.env.CAMPUS_DAILY_DEADLINE_SIMULATION_TEST_TARGET_URL;
const enabled = process.env.TEST_DATABASE_ISOLATED === 'true' && Boolean(target);
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/campus_daily_deadline_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({pool: new Pool({connectionString: source, max: 3})}) }) as DatabaseService;
afterAll(() => db.destroy());

describe.runIf(enabled)('Campus daily attendance deadline in a captured world', () => {
  it('uses one dated campus deadline for Work, escalation and the reminder worker while leaving source and sibling unchanged', async () => {
    const f = await createTimetableCampusReadersFixture(db, 'synthetic-campus-deadline');
    const { schoolId, owner, teacher, date } = f;
    await db.updateTable('institution_campuses').set({ timezone: 'Asia/Kolkata' }).where('id', '=', f.south.id).execute();
    await sql`UPDATE staff_responsibility_types SET capability_permissions=capability_permissions||ARRAY['attendance.view','attendance.record']
      WHERE id=${f.roleId}::uuid`.execute(db);
    const now = new Date().toISOString(), store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3);
    const opened: DatabaseService[] = [];
    try {
      const snapshot = await store.capture(schoolId, now);
      const open = async () => {
        const run = randomUUID(), scenario = randomUUID(), namespace = `scenario:${scenario}:run:${run}` as const;
        const branch = await createSimulationBranch(store.pool, snapshot, { run_id: run, school_id: schoolId, scenario_id: scenario, namespace_id: namespace });
        const driver = new SimulationBranchDriver(store.pool, branch, snapshot), compiler = new PostgresDialect({ pool: store.pool });
        const database = new Kysely<Database>({ dialect: {
          createDriver: () => driver, createAdapter: () => compiler.createAdapter(),
          createQueryCompiler: () => compiler.createQueryCompiler(), createIntrospector: c => compiler.createIntrospector(c),
        } }) as DatabaseService;
        opened.push(database);
        const at = <T>(time: string, work: () => Promise<T>) => executionEnvironmentStorage.run(
          simulationRequestEnvironment({ institution_id: schoolId, scenario_id: scenario, run_id: run,
            virtual_now: date + 'T' + time + 'Z', source_snapshot_ref: `sha256:${snapshot.content_hash}`,
            manifest_ref: 'campus-daily-deadline-test', checked_at: now }), work);
        return { database, namespace, at };
      };
      const world = await open(), sibling = await open();
      const familyClass = async (database: DatabaseService) => {
        const {core}=ownedParticipationTestServices(database);
        const repository=new WorkspaceRepository(database,new ResponsibilityProjectionService(core));
        const snapshot=await repository.load({user_id:f.guardian.id,school_id:schoolId,at:new Date(date+'T06:00:00Z'),
          execution_environment:executionEnvironmentStorage.getStore() ?? null});
        return snapshot.relationships.find(item=>item.student_id===f.learner.id)?.class_label;
      };
      const controller = new OperatingRulesController(world.database);
      const inbox = new RequestsService(world.database, undefined, new ExecutionDataPlaneScope());
      const work = async (actor: AuthUser, portal: string) => (await inbox.inbox(actor, { portal })).items
        .find(item => item.kind === 'attendance_register' && item.source_id === f.classId);
      const events = new SchoolEventService(world.database);
      const reminders = async () => {
        const select = (connection: DatabaseService) => connection.selectFrom('event_outbox').select(['payload','notification_payload'])
          .where('school_id', '=', schoolId).where('aggregate_id', '=', f.classId).where('event_type', '=', 'attendance.register.overdue').execute();
        // Release the test branch's scan lease so the synthetic clock can advance independently from host time.
        await sql`UPDATE event_maintenance_leases SET last_claimed_at=NULL WHERE task_name='attendance_register_overdue_scan'`.execute(world.database);
        await (events as unknown as { enqueueOverdueRegisters(): Promise<void> }).enqueueOverdueRegisters();
        return select(world.database);
      };
      await world.at('05:59:59.999', async () => {
        await sql`INSERT INTO institution_operating_rules(school_id,updated_by,attendance_academic_mode)
          VALUES(${schoolId}::uuid,${owner.id}::uuid,'daily_class')
          ON CONFLICT(school_id) DO UPDATE SET attendance_academic_mode='daily_class'`.execute(world.database);
        await world.database.updateTable('class_sections').set({cohort_kind:'coaching_batch',grade:'JEE Dropper',section:'Batch A'})
          .where('school_id','=',schoolId).where('id','=',f.classId).execute();
        const request = { authUser: owner } as AuthenticatedRequest;
        const current = await controller.getCampusDailyDeadline(request, schoolId, f.south.id);
        request.body = { request_id: randomUUID(), expected_revision: current.revision,
          expected_institution_revision: current.institution_revision, expected_institution_time_zone: 'UTC',
          expected_campus_time_zone: 'Asia/Kolkata', override: { cutoff: '11:30' } };
        const accepted = await controller.putCampusDailyDeadline(request, schoolId, f.south.id);
        expect(await controller.putCampusDailyDeadline(request, schoolId, f.south.id)).toEqual(accepted);
        const rows = await attendanceWorkspace(world.database, schoolId, owner.id, 'admin', date, true);
        expect(rows.find(row => row.class_section_id === f.classId)?.submission_due_at).toEqual(new Date(date + 'T06:00:00Z'));
        expect(rows.find(row => row.class_section_id !== f.classId)?.submission_due_at).toEqual(new Date(date + 'T10:30:00Z'));
        expect(await work(teacher,'teacher')).toBeUndefined();
        expect(await reminders()).toEqual([]);
      });
      await world.at('06:00:00', async () => {
        expect(await work(teacher,'teacher')).toMatchObject({ due_at: date + 'T06:00:00.000Z' });
        const scopedWork = async (work_campus_id: string) => (await inbox.workspaceItems(teacher,{
          school_id:schoolId,school_name:"Synthetic campus",timezone:"UTC",environment_namespace_id:world.namespace,
          recorded_at:new Date(date+'T06:00:00Z').toISOString(),work_campus_id,membership_roles:["staff"],relationships:[],assignments:[],
        })).filter(item => item.kind === 'attendance_register');
        expect(await scopedWork(f.south.id)).toEqual([expect.objectContaining({ source_id:f.classId,subject_label:"South Campus",title:"JEE Dropper Batch A register is due" })]);
        expect(await scopedWork(f.north.id)).toEqual([]);
        expect(await familyClass(world.database)).toBe('JEE Dropper Batch A');
        const message = { id:randomUUID(),payload:{ class_section_id:f.classId,date,session_id:null }};
        expect(await attendanceTaskPlaces(world.database,schoolId,[message])).toEqual([
          {message_id:message.id,campus_id:f.south.id,location_label:"South Campus"},
        ]);
        expect(await work(owner,'principal')).toBeUndefined();
        expect(await reminders()).toEqual([]);
      });
      await world.at('06:15:00', async () => {
        const emitted = await reminders();
        expect(emitted).toMatchObject([{
          payload: { campus_deadline_id: f.south.id, campus_deadline_revision: 1 },
          notification_payload: { body:'JEE Dropper Batch A attendance has not been submitted.' },
        }]);
        expect(await reminders()).toEqual(emitted);
        expect(await work(owner,'principal')).toBeUndefined();
      });
      await world.at('07:00:00', async () => {
        expect(await work(owner,'principal')).toMatchObject({ due_at: date + 'T06:00:00.000Z' });
      });
      const found = async (database: DatabaseService) => (await attendanceWorkspace(database, schoolId, owner.id, 'admin', date, true))
        .find(row => row.class_section_id === f.classId)?.submission_due_at;
      expect(await found(db)).toEqual(new Date(date + 'T10:30:00Z'));
      expect((await attendanceWorkspace(db,schoolId,owner.id,'admin',date,true)).find(row=>row.class_section_id===f.classId)?.class_name).toBe('Class 7 A');
      expect(await familyClass(db)).toBe('Class 7 A');
      await sibling.at('07:00:00', async () => {
        expect(await found(sibling.database)).toEqual(new Date(date + 'T10:30:00Z'));
        expect(await familyClass(sibling.database)).toBe('Class 7 A');
      });
      expect(await db.selectFrom('event_outbox').select('id').where('school_id', '=', schoolId)
        .where('event_type', '=', 'attendance.register.overdue').execute()).toEqual([]);
    } finally {
      await Promise.all(opened.map(connection => connection.destroy()));
      await store.pool.end();
    }
  }, 120000);
});
