import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/reminder_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 3 }) }) }) as DatabaseService;
afterAll(() => db.destroy());

async function prepare(mode: 'daily_class' | 'scheduled_session') {
  const f = await createClassPracticeFixture(db, { namedCalendar: true });
  // These places are one civil date apart. Choose a pair away from local midnight.
  const now = new Date();
  const wallHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Honolulu', hour: 'numeric', hourCycle: 'h23' }).format(now));
  const useAlternate = wallHour === 0 || wallHour === 23;
  const siteZone = useAlternate ? 'Etc/GMT+12' : 'Pacific/Honolulu';
  const institutionZone = useAlternate ? 'Pacific/Fiji' : 'Pacific/Kiritimati';
  await db.updateTable('schools').set({ timezone: institutionZone, attendance_submission_cutoff: '00:00' }).where('id', '=', f.schoolId).execute();
  const campus = await db.insertInto('institution_campuses').values({ school_id: f.schoolId, campus_type: 'branch', name: 'Reminder site', code: 'REMINDER', timezone: siteZone, created_by: f.owner.id, updated_by: f.owner.id }).returning('id').executeTakeFirstOrThrow();
  const dates = (await sql<{ site_day: string; institution_day: string; weekday: number; starts_at: Date; ends_at: Date; future_start: Date; future_end: Date }>`SELECT
    (now() AT TIME ZONE ${siteZone})::date::text AS site_day, (now() AT TIME ZONE ${institutionZone})::date::text AS institution_day,
    extract(isodow FROM now() AT TIME ZONE ${siteZone})::int AS weekday,
    ((now() AT TIME ZONE ${siteZone})::date+time '00:01') AT TIME ZONE ${siteZone} AS starts_at,
    ((now() AT TIME ZONE ${siteZone})::date+time '00:02') AT TIME ZONE ${siteZone} AS ends_at,
    ((now() AT TIME ZONE ${siteZone})::date+time '23:00') AT TIME ZONE ${siteZone} AS future_start,
    ((now() AT TIME ZONE ${siteZone})::date+time '23:10') AT TIME ZONE ${siteZone} AS future_end`.execute(db)).rows[0]!;
  expect(dates.site_day).not.toEqual(dates.institution_day);
  await db.insertInto('class_campus_placements').values({ school_id: f.schoolId, class_section_id: f.classId, campus_id: campus.id, effective_from: dates.site_day, assigned_by: f.owner.id }).execute();
  await sql`INSERT INTO institution_operating_rules(school_id,attendance_academic_mode,attendance_session_close_after_minutes,attendance_overdue_reminder_minutes,attendance_overdue_escalation_minutes,updated_by)
    VALUES(${f.schoolId}::uuid,${mode},0,0,60,${f.owner.id}::uuid)
    ON CONFLICT(school_id) DO UPDATE SET attendance_academic_mode=excluded.attendance_academic_mode,attendance_session_close_after_minutes=0,attendance_overdue_reminder_minutes=0`.execute(db);
  const subject = await db.insertInto('subjects').values({ school_id: f.schoolId, name: 'Reminder subject', code: 'REM', short_name: 'REM' }).returning('id').executeTakeFirstOrThrow();
  const slotId = randomUUID();
  const version = (await sql<{ id: string }>`INSERT INTO schedule_versions(school_id,term_id,class_section_id,starts_on,ends_on,created_by)
    VALUES(${f.schoolId}::uuid,${f.termId}::uuid,${f.classId}::uuid,${dates.site_day}::date,${dates.site_day}::date,${f.owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
  const clocks = { [dates.site_day]: { timezone: siteZone, campus_id: campus.id, starts_at: dates.starts_at.toISOString(), ends_at: dates.ends_at.toISOString() } };
  await sql`INSERT INTO schedule_periods(id,version_id,weekday,period_number,starts_at,ends_at,subject_id,teacher_user_id,title,slot_type,operating_clocks)
    VALUES(${slotId}::uuid,${version.id}::uuid,${dates.weekday},1,'00:01','00:02',${subject.id}::uuid,${f.teacher.id}::uuid,'Reminder lesson','class',${JSON.stringify(clocks)}::jsonb)`.execute(db);
  if (mode === 'scheduled_session') {
    const futureClock = { [dates.site_day]: { timezone: siteZone, campus_id: campus.id, starts_at: dates.future_start.toISOString(), ends_at: dates.future_end.toISOString() } };
    await sql`INSERT INTO schedule_periods(version_id,weekday,period_number,starts_at,ends_at,subject_id,teacher_user_id,title,slot_type,operating_clocks)
      VALUES(${version.id}::uuid,${dates.weekday},2,'23:00','23:10',${subject.id}::uuid,${f.teacher.id}::uuid,'Future lesson','class',${JSON.stringify(futureClock)}::jsonb)`.execute(db);
  }
  await sql`UPDATE schedule_versions SET state='published',published_at=now() WHERE id=${version.id}::uuid`.execute(db);
  const scan = async () => {
    await sql`UPDATE event_maintenance_leases SET last_claimed_at=NULL WHERE task_name='attendance_register_overdue_scan'`.execute(db);
    await (f.events as unknown as { enqueueOverdueRegisters(): Promise<void> }).enqueueOverdueRegisters();
  };
  return { ...f, dates, scan, slotId };
}

describe.skipIf(!enabled)('attendance reminder operating clocks', () => {
  it('reminds the exact daily register on the class campus date once', async () => {
    const f = await prepare('daily_class');
    await f.scan();
    await f.scan();
    const reminders = await db.selectFrom('event_outbox').select(['payload','audience_user_ids']).where('school_id', '=', f.schoolId).where('event_type', '=', 'attendance.register.overdue').execute();
    expect(reminders).toEqual([expect.objectContaining({ audience_user_ids: [f.teacher.id], payload: expect.objectContaining({ term_id: f.termId, class_section_id: f.classId, date: f.dates.site_day }) })]);
  });
  it('materializes the exact scheduled session and waits for its retained clock', async () => {
    const f = await prepare('scheduled_session');
    await f.scan();
    await f.scan();
    await f.scan();
    const reminders = await db.selectFrom('event_outbox').select(['payload','audience_user_ids']).where('school_id', '=', f.schoolId).where('event_type', '=', 'attendance.session.overdue').execute();
    expect(reminders).toEqual([expect.objectContaining({ audience_user_ids: [f.teacher.id], payload: expect.objectContaining({term_id: f.termId, class_section_id: f.classId, date: f.dates.site_day, period_number: 1}) })]);
  });
});
