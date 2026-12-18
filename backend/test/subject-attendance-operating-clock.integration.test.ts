import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { createLiveExecutionEnvironment } from '../src/campus-model-core/execution-environment.runtime.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { academicParticipationTestServices } from './academic-participation.test-support.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/subject_clock_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 3 }) }) }) as DatabaseService;
afterAll(() => db.destroy());

describe.skipIf(!enabled)('Subject attendance operating calendar', () => {
  it('projects an accepted half-day on the class campus day without inventing checkout evidence', async () => {
    const f = await createClassPracticeFixture(db, { namedCalendar: true });
    const day = new Date(Date.parse(f.date) + 86_400_000).toISOString().slice(0,10);
    const now = new Date(day + 'T00:00:00Z');
    await db.updateTable('schools').set({ timezone: 'Pacific/Honolulu' }).where('id', '=', f.schoolId).execute();
    const campus = await db.insertInto('institution_campuses').values({
      school_id: f.schoolId, campus_type: 'branch', name: 'Eastern site', code: 'EAST-SUBJECT',
      timezone: 'Pacific/Kiritimati', created_by: f.owner.id, updated_by: f.owner.id,
    }).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_campus_placements').values({
      school_id: f.schoolId, class_section_id: f.classId, campus_id: campus.id, effective_from: day,
      assigned_by: f.owner.id,
    }).execute();
    await sql`UPDATE institution_operating_rules SET attendance_academic_mode='daily_class' WHERE school_id=${f.schoolId}::uuid`.execute(db);
    const subjects = await db.insertInto('subjects').values([
      { school_id: f.schoolId, code: 'EARLY', name: 'Early lesson', short_name: 'Early' },
      { school_id: f.schoolId, code: 'LATE', name: 'Later lesson', short_name: 'Later' },
    ]).returning('id').execute();
    const version = (await sql<{ id: string }>`INSERT INTO schedule_versions(school_id,term_id,class_section_id,starts_on,ends_on,created_by)
      VALUES(${f.schoolId}::uuid,${f.termId}::uuid,${f.classId}::uuid,${day}::date,${day}::date,${f.owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
    const weekday = new Date(day + 'T12:00:00Z').getUTCDay() || 7;
    for (const [index, subject] of subjects.entries()) {
      const starts = index === 0 ? '09:00' : '11:00', ends = index === 0 ? '10:00' : '12:00';
      const clocks = { [day]: { timezone: 'Pacific/Kiritimati', campus_id: campus.id,
        starts_at: new Date(day + 'T' + starts + ':00+14:00').toISOString(),
        ends_at: new Date(day + 'T' + ends + ':00+14:00').toISOString() } };
      await sql`INSERT INTO schedule_periods(version_id,weekday,period_number,starts_at,ends_at,subject_id,teacher_user_id,title,slot_type,operating_clocks)
        VALUES(${version.id}::uuid,${weekday},${index + 1},${starts}::time,${ends}::time,${subject.id}::uuid,${f.teacher.id}::uuid,'Subject lesson','class',${JSON.stringify(clocks)}::jsonb)`.execute(db);
    }
    await sql`UPDATE schedule_versions SET state='published',published_at=now() WHERE id=${version.id}::uuid`.execute(db);
    const siblingCalendar = await db.insertInto('academic_calendars').values({ school_id: f.schoolId, name: 'Sibling calendar' }).returning('id').executeTakeFirstOrThrow();
    const siblingTerm = await db.insertInto('academic_terms').values({
      school_id: f.schoolId, calendar_id: siblingCalendar.id, academic_year: '2026-27',
      name: 'Overlapping period', starts_on: day, ends_on: day, attendance_threshold: '85', is_active: true,
    }).returning('id').executeTakeFirstOrThrow();
    const services = academicParticipationTestServices(db);
    const request = { authUser: f.owner, requestId: randomUUID(), headers: { 'idempotency-key': randomUUID() } } as unknown as AuthenticatedRequest;
    const read = () => db.selectFrom('subject_attendance').select(['subject_id','classes_held','classes_attended','classes_excused'])
      .where('student_id','=',f.learner.id).where('term_id','=',f.termId).orderBy('subject_id').execute();
    await executionEnvironmentStorage.run(createLiveExecutionEnvironment({
      institution_id: f.schoolId, clock: { now: () => now, nowIso: () => now.toISOString() },
    }), async () => {
      await db.transaction().execute(tx => services.bridge.saveDailyRecordsInTransaction(tx, f.owner, f.schoolId, f.classId, day,
        { expected_revision: 0, records: [{ student_id: f.learner.id, status: 'half_day' }, { student_id: f.secondLearner.id, status: 'present' }] }, request));
      const expected = [
        { subject_id: subjects[0]!.id, classes_held: 1, classes_attended: 1, classes_excused: 0 },
        { subject_id: subjects[1]!.id, classes_held: 1, classes_attended: 0, classes_excused: 0 },
      ].sort((a,b) => a.subject_id.localeCompare(b.subject_id));
      expect(await read()).toEqual(expected);
      await services.school.refreshSubjectAttendance(db, [f.learner.id]);
      expect(await read()).toEqual(expected);
      const marks = (await sql<{ date: string; status: string; check_out_at: Date | null }>`SELECT date::text,status,check_out_at
        FROM attendance_records WHERE student_id=${f.learner.id}::uuid`.execute(db)).rows;
      expect(marks).toEqual([{ date: day, status: 'half_day', check_out_at: null }]);
      const principal = await services.school.principalHomeScreen(f.owner, day);
      expect(principal.classes.map(row => [row.id, row.term_id])).toEqual([[f.classId, f.termId]]);
      const { captureAcademicContext } = await import('../src/academic-reports/academic-record-context.js');
      expect(await captureAcademicContext(db, f.schoolId, f.classId, f.termId)).toMatchObject({ term_id: f.termId });
      await expect(captureAcademicContext(db, f.schoolId, f.classId, siblingTerm.id)).rejects.toThrow('context is unavailable');
      const analytics = new AnalyticsService(db, services.school);
      const campusReport = await analytics.overview(f.owner, f.schoolId, 'principal', { campus_id: campus.id });
      expect(campusReport).toMatchObject({ term: { id: f.termId }, range: { to: day } });
      expect(campusReport.attendance?.subjects).toEqual([
        expect.objectContaining({ id: subjects[0]!.id, held: 2, attended: 2 }),
        expect.objectContaining({ id: subjects[1]!.id, held: 2, attended: 1 }),
      ]);
      const family = await analytics.overview(f.guardian, f.schoolId, 'parent', { student_id: f.learner.id });
      expect(family).toMatchObject({ term: { id: f.termId }, range: { to: day } });
      expect(family.attendance?.subjects).toEqual([
        expect.objectContaining({ id: subjects[0]!.id, held: 1, attended: 1 }),
        expect.objectContaining({ id: subjects[1]!.id, held: 1, attended: 0 }),
      ]);
      expect(await services.school.parentAttendance(f.guardian, f.learner.id)).toMatchObject({ today: { date: day, status: 'half_day' } });


    });
  }, 30000);
});
