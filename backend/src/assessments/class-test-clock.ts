import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { primaryClassCampus } from '../common/class-campus-view.js';
import { effectiveTeacherSchedule } from '../day-plans/schedule.js';

type Db = Kysely<Database> | Transaction<Database>;
type ClassTestContext = { school_id: string; class_section_id: string; subject_id: string; term_id: string };
type ClassTestTiming = ClassTestContext & { scheduled_at: Date | string; duration_minutes: number | null };
export interface ClassTestPeriod {
  id: string;
  date: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
}

/** Resolve the clock of the exact effective period, including a daily-plan or
 * recurring timetable's retained venue clock. Legacy periods use the same
 * fallback as the owning timetable. Search neighbouring civil dates because the
 * institution and teaching venue can be on different dates. */
export async function classTestPeriodAt(db: Db, input: ClassTestTiming): Promise<ClassTestPeriod | null> {
  const rows = (await sql<ClassTestPeriod>`SELECT schedule.id,day.date::text AS date,schedule.title,
      schedule.effective_starts_at AS starts_at,schedule.effective_ends_at AS ends_at,schedule.effective_timezone AS time_zone
    FROM generate_series(-2,2) offset_days(days)
    CROSS JOIN LATERAL (SELECT (${input.scheduled_at}::timestamptz AT TIME ZONE 'UTC')::date+offset_days.days AS date) day
    CROSS JOIN LATERAL (${effectiveTeacherSchedule(input.school_id,sql`day.date`)}) schedule
    WHERE schedule.class_section_id=${input.class_section_id}::uuid AND schedule.subject_id=${input.subject_id}::uuid
      AND schedule.term_id=${input.term_id}::uuid AND schedule.slot_type='class' AND NOT schedule.cancelled
      AND NOT EXISTS (SELECT 1 FROM school_calendar_days closure
        WHERE closure.school_id=${input.school_id}::uuid AND closure.date=day.date AND NOT closure.is_instructional)
      AND schedule.effective_starts_at<=${input.scheduled_at}::timestamptz
      AND schedule.effective_ends_at>=${input.scheduled_at}::timestamptz+make_interval(mins=>${input.duration_minutes ?? 1})
    ORDER BY schedule.id LIMIT 2`.execute(db)).rows;
  if (rows.length > 1) throw new ConflictException('More than one teaching period matches this class test. Review the published timetable.');
  return rows[0] ?? null;
}

export async function classTestDayContext(db: Db, input: ClassTestContext, day: string) {
  const clock = (await sql<{ timezone: string }>`SELECT COALESCE(campus.timezone,school.timezone) AS timezone
    FROM schools school LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`${input.class_section_id}`,{date:sql`${day}`})}) campus ON true
    WHERE school.id=${input.school_id}::uuid`.execute(db)).rows[0]!;
  const periods = (await sql<ClassTestPeriod>`SELECT schedule.id,${day}::text AS date,schedule.title,
      schedule.effective_starts_at AS starts_at,schedule.effective_ends_at AS ends_at,schedule.effective_timezone AS time_zone
    FROM (${effectiveTeacherSchedule(input.school_id,day)}) schedule
    WHERE schedule.class_section_id=${input.class_section_id}::uuid AND schedule.subject_id=${input.subject_id}::uuid
      AND schedule.term_id=${input.term_id}::uuid AND schedule.slot_type='class' AND NOT schedule.cancelled
      AND NOT EXISTS (SELECT 1 FROM school_calendar_days closure
        WHERE closure.school_id=${input.school_id}::uuid AND closure.date=${day}::date AND NOT closure.is_instructional)
    ORDER BY schedule.effective_starts_at,schedule.id`.execute(db)).rows;
  return { ...input, date: day, default_time_zone: clock.timezone, periods };
}

/** Unscheduled drafts may be created before a timetable is available. Use the
 * dated primary placement in that case, never a device or assumed country clock. */
export async function classTestDraftClock(db: Db, input: ClassTestTiming, reviewed?: string) {
  const period = await classTestPeriodAt(db,{ ...input, duration_minutes: 1 });
  const timezone = period?.time_zone ?? (await sql<{ timezone: string }>`SELECT COALESCE(campus.timezone,school.timezone) AS timezone
    FROM schools school LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`${input.class_section_id}`,{instant:sql`${input.scheduled_at}`})}) campus ON true
    WHERE school.id=${input.school_id}::uuid`.execute(db)).rows[0]!.timezone;
  if (reviewed && reviewed !== timezone) throw new ConflictException('The class test time zone changed. Review the current teaching period and time.');
  const day = period?.date ?? (await sql<{ day: string }>`SELECT (${input.scheduled_at}::timestamptz AT TIME ZONE ${timezone})::date::text AS day`.execute(db)).rows[0]!.day;
  return { day, timezone };
}

export async function scheduledClassTestClock(db: Db, input: ClassTestTiming, now: Date, reviewed?: string | null) {
  const period = await classTestPeriodAt(db,input);
  if (!period) throw new BadRequestException('The class test must fit within an effective period for the selected subject.');
  if (reviewed && reviewed !== period.time_zone) throw new ConflictException('The class test time zone changed. Review the current teaching period and time.');
  const dates = (await sql<{ today: string; start_day: string; end_day: string }>`SELECT
    (${now}::timestamptz AT TIME ZONE ${period.time_zone})::date::text AS today,
    (${input.scheduled_at}::timestamptz AT TIME ZONE ${period.time_zone})::date::text AS start_day,
    ((${input.scheduled_at}::timestamptz+make_interval(mins=>${input.duration_minutes ?? 1})) AT TIME ZONE ${period.time_zone})::date::text AS end_day`.execute(db)).rows[0]!;
  if (dates.start_day !== period.date || dates.end_day !== period.date) throw new BadRequestException('A class test must start and finish on one school day.');
  if (period.date <= dates.today) throw new BadRequestException('A class test must be scheduled for a future school day.');
  return { day: period.date, timezone: period.time_zone };
}
