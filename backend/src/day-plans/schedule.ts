import { BadRequestException } from "@nestjs/common";
import { sql, type RawBuilder } from "kysely";
import type { PlanDb, PlanPeriod } from "./contracts.js";
import { lockCampusSpaceUse } from "../common/campus-space-use.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { PublishedSchedulePeriodClock } from "../campus-model-core/contracts.js";
import { dayPlanPeriodClocks } from "./operating-clocks.js";
export interface ScheduleRow extends PlanPeriod {
  id: string;
  class_section_id: string;
  term_id: string;
  weekday: number;
  teacher_designation: string;
  subject_id: string | null;
  day_plan_id: string | null;
  plan_version: number | null;
  notice: string;
  coverage_status: string;
  occurrence_key: string;
  source_kind: "daily_plan" | "published_timetable" | "legacy_timetable";
  source_record_id: string;
  source_revision: number;
  source_version: number | null;
  coverage_record_id: string | null;
  coverage_task_id: string | null;
  coverage_task_revision: number | null;
  original_teacher_user_id: string | null;
  replacement_staff_profile_id: string | null;
  coverage_accepted_at: Date | null;
  operating_timezone: string | null;
  operating_campus_id: string | null;
  operating_starts_at: Date | null;
  operating_ends_at: Date | null;
  effective_starts_at: Date;
  effective_ends_at: Date;
  effective_timezone: string;
}
/** Resolve the operating clock from the selected published schedule source. */
export function publishedPeriodClockJoins(schoolId: string | RawBuilder<unknown>, date: string | RawBuilder<unknown>) {
  return sql`LEFT JOIN day_plan_periods daily ON schedule.source_kind='daily_plan'
      AND daily.school_id=${schoolId}::uuid AND daily.plan_id=schedule.source_record_id AND daily.id=schedule.id
    LEFT JOIN schedule_periods recurring ON schedule.source_kind='published_timetable'
      AND recurring.version_id=schedule.source_record_id AND recurring.id=schedule.id
    LEFT JOIN LATERAL (SELECT COALESCE(daily.operating_clock,recurring.operating_clocks->to_char(${date}::date,'YYYY-MM-DD')) AS clock) accepted ON true`;
}

/** Resolve the teaching appointment from the exact version picked by the effective schedule. */
export function effectiveTeacherSchedule(schoolId: string | RawBuilder<unknown>, date: string | RawBuilder<unknown>) {
  const institutionZone = sql`(SELECT clock_school.timezone FROM schools clock_school WHERE clock_school.id=${schoolId}::uuid)`;
  return sql<ScheduleRow>`
    SELECT schedule.*, CASE WHEN schedule.teacher_user_id IS NULL
      THEN COALESCE(daily.teacher_person_id, recurring.teacher_person_id) END AS teacher_person_id,
      accepted.clock->>'timezone' AS operating_timezone,
      (accepted.clock->>'campus_id')::uuid AS operating_campus_id,
      (accepted.clock->>'starts_at')::timestamptz AS operating_starts_at,
      (accepted.clock->>'ends_at')::timestamptz AS operating_ends_at,
      COALESCE((accepted.clock->>'starts_at')::timestamptz,(${date}::date+schedule.starts_at) AT TIME ZONE ${institutionZone}) AS effective_starts_at,
      COALESCE((accepted.clock->>'ends_at')::timestamptz,(${date}::date+schedule.ends_at) AT TIME ZONE ${institutionZone}) AS effective_ends_at,
      COALESCE(accepted.clock->>'timezone',${institutionZone}) AS effective_timezone
    FROM effective_school_schedule_v4(${schoolId}::uuid,${date}::date) schedule
    ${publishedPeriodClockJoins(schoolId,date)}
  `;
}

export async function effectiveSchedule(
  db: PlanDb,
  schoolId: string,
  date: string,
) {
  return (
    await sql<ScheduleRow>`SELECT * FROM (${effectiveTeacherSchedule(schoolId,date)}) schedule ORDER BY starts_at,period_number`.execute(
      db,
    )
  ).rows;
}
export async function lockSchedule(db: PlanDb, schoolId: string) {
  await lockCampusSpaceUse(db, schoolId);
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(
    db,
  );
}

function retainedPeriodClock(row: ScheduleRow): PublishedSchedulePeriodClock {
  return {
    starts_at: row.effective_starts_at.toISOString(), ends_at: row.effective_ends_at.toISOString(),
    campus_id: row.operating_campus_id, timezone: row.effective_timezone,
  };
}

export function dailyPlanClocks(db: PlanDb, schoolId: string, date: string, classId: string, periods: PlanPeriod[], prior: ScheduleRow[], planningCampusId?: string | null) {
  const existing = new Map(prior.filter(row => row.class_section_id === classId && !row.cancelled).map(row => [row.period_number, row]));
  const retained = new Map<number, PublishedSchedulePeriodClock>();
  const now = executionNow();
  for (const period of periods) {
    const row = existing.get(period.period_number);
    if (!period.cancelled && row && (row.operating_timezone || row.day_plan_id || row.effective_starts_at <= now)
      && period.starts_at === row.starts_at && period.ends_at === row.ends_at && (period.space_id ?? null) === (row.space_id ?? null)) {
      retained.set(period.period_number, retainedPeriodClock(row));
    }
  }
  return dayPlanPeriodClocks(db, schoolId, date, classId, periods, retained, planningCampusId);
}

export interface ScheduleConflict {
  period_number: number;
  other_period: number;
  class_name: string;
  type: "class" | "teacher" | "room";
}
export async function scheduleConflicts(
  db: PlanDb,
  schoolId: string,
  date: string,
  classId: string,
  periods: PlanPeriod[],
  clocks?: ReadonlyMap<number, PublishedSchedulePeriodClock>,
): Promise<ScheduleConflict[]> {
  const others = (await sql<ScheduleRow>`SELECT candidate.* FROM
    generate_series(${date}::date-2,${date}::date+2,'1 day') AS day
    CROSS JOIN LATERAL (${effectiveTeacherSchedule(schoolId,sql`day::date`)}) candidate
    WHERE NOT candidate.cancelled AND (day::date<>${date}::date OR candidate.class_section_id<>${classId}::uuid)
  `.execute(db)).rows;
  const intervals = clocks ?? await dayPlanPeriodClocks(db, schoolId, date, classId, periods);
  const classes = (
    await sql<{
      id: string;
      name: string;
    }>`SELECT id,academic_class_label(cohort_kind,grade,section) AS name FROM class_sections WHERE school_id=${schoolId}::uuid`.execute(
      db,
    )
  ).rows;
  const names = new Map(classes.map((c) => [c.id, c.name]));
  const result: ScheduleConflict[] = [];
  const peopleByUser = new Map<string, string>();
  if (periods.some(period => period.teacher_person_id) || others.some(period => period.teacher_person_id)) {
    const users = [...new Set([...periods, ...others].flatMap(period => period.teacher_user_id ? [period.teacher_user_id] : []))];
    if (users.length) {
      const linked = (await sql<{ account_user_id: string; id: string }>`SELECT account_user_id,id FROM school_people
        WHERE school_id=${schoolId}::uuid AND account_user_id=ANY(${users}::uuid[]) AND retired_at IS NULL`.execute(db)).rows;
      for (const person of linked) peopleByUser.set(person.account_user_id, person.id);
    }
  }
  const teacherPerson = (period: PlanPeriod) =>
    period.teacher_person_id ?? (period.teacher_user_id ? peopleByUser.get(period.teacher_user_id) : undefined);
  const active = periods.filter((p) => !p.cancelled);
  const overlap = (a: PublishedSchedulePeriodClock, from: string | Date, until: string | Date) =>
    Date.parse(a.starts_at) < new Date(until).getTime() && new Date(from).getTime() < Date.parse(a.ends_at);
  for (let i = 0; i < active.length; i++) {
    const a = active[i]!;
    const clock = intervals.get(a.period_number)!;
    for (const b of active.slice(i + 1)) {
      const other = intervals.get(b.period_number)!;
      if (overlap(clock, other.starts_at, other.ends_at))
        result.push({
          period_number: a.period_number,
          other_period: b.period_number,
          class_name: names.get(classId) ?? "This class",
          type: "class",
        });
    }
    for (const b of others) {
      if (!overlap(clock, b.effective_starts_at, b.effective_ends_at)) continue;
      if (b.class_section_id === classId) {
        result.push({ period_number: a.period_number, other_period: b.period_number, class_name: names.get(classId) ?? "This class", type: "class" });
        continue;
      }
      if ((a.teacher_user_id && a.teacher_user_id === b.teacher_user_id) ||
          (teacherPerson(a) && teacherPerson(a) === teacherPerson(b)))
        result.push({
          period_number: a.period_number,
          other_period: b.period_number,
          class_name: names.get(b.class_section_id) ?? "Another class",
          type: "teacher",
        });
      if (
        (a.space_id && b.space_id ? a.space_id === b.space_id : a.room.trim() &&
        a.room.trim().toLowerCase() === b.room.trim().toLowerCase() &&
        (!clock.campus_id || !b.operating_campus_id || clock.campus_id === b.operating_campus_id)) &&
        a.slot_type !== "break" &&
        b.slot_type !== "break"
      )
        result.push({
          period_number: a.period_number,
          other_period: b.period_number,
          class_name: names.get(b.class_section_id) ?? "Another class",
          type: "room",
        });
    }
  }
  return result;
}
// Weekly edits share the same schedule lock and cannot invalidate a published day plan.
export async function protectPublishedPlans(db: PlanDb, schoolId: string) {
  const days = (
    await sql<{
      date: string;
    }>`SELECT DISTINCT date FROM day_plans WHERE school_id=${schoolId}::uuid AND published_version IS NOT NULL AND date>=(SELECT (${executionNow()}::timestamptz AT TIME ZONE timezone)::date-2 FROM schools WHERE id=${schoolId}::uuid)`.execute(
      db,
    )
  ).rows;
  for (const { date } of days) {
    const schedule = await effectiveSchedule(db, schoolId, date);
    const ids = [
      ...new Set(
        schedule.filter((p) => p.day_plan_id).map((p) => p.class_section_id),
      ),
    ];
    for (const id of ids)
      if (
        (
          await scheduleConflicts(
            db,
            schoolId,
            date,
            id,
            schedule.filter((p) => p.class_section_id === id),
            new Map(schedule.filter(p => p.class_section_id === id && !p.cancelled).map(p => [p.period_number, retainedPeriodClock(p)])),
          )
        ).length
      )
        throw new BadRequestException(
          `This weekly change conflicts with a published day plan on ${date}. Revise that day's plan first.`,
        );
  }
}
