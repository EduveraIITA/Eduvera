import { BadRequestException } from "@nestjs/common";
import { sql, type RawBuilder } from "kysely";
import type { PlanDb, PlanPeriod } from "./contracts.js";
import { lockCampusSpaceUse } from "../common/campus-space-use.js";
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
}
/** Resolve the teaching appointment from the exact version picked by the effective schedule. */
export function effectiveTeacherSchedule(schoolId: string | RawBuilder<unknown>, date: string | RawBuilder<unknown>) {
  return sql<ScheduleRow>`
    SELECT schedule.*, CASE WHEN schedule.teacher_user_id IS NULL
      THEN COALESCE(daily.teacher_person_id, recurring.teacher_person_id) END AS teacher_person_id,
      accepted.clock->>'timezone' AS operating_timezone,
      (accepted.clock->>'campus_id')::uuid AS operating_campus_id,
      (accepted.clock->>'starts_at')::timestamptz AS operating_starts_at,
      (accepted.clock->>'ends_at')::timestamptz AS operating_ends_at
    FROM effective_school_schedule_v4(${schoolId}::uuid,${date}::date) schedule
    LEFT JOIN day_plan_periods daily ON schedule.source_kind='daily_plan'
      AND daily.school_id=${schoolId}::uuid AND daily.plan_id=schedule.source_record_id AND daily.id=schedule.id
    LEFT JOIN schedule_periods recurring ON schedule.source_kind='published_timetable'
      AND recurring.version_id=schedule.source_record_id AND recurring.id=schedule.id
    LEFT JOIN LATERAL (SELECT recurring.operating_clocks->to_char(${date}::date,'YYYY-MM-DD') AS clock) accepted ON true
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
  current?: ScheduleRow[],
): Promise<ScheduleConflict[]> {
  const others = (current ?? await effectiveSchedule(db, schoolId, date)).filter(
    (p) => p.class_section_id !== classId && !p.cancelled,
  );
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
  const overlap = (a: PlanPeriod, b: PlanPeriod) =>
    a.starts_at.slice(0, 5) < b.ends_at.slice(0, 5) &&
    b.starts_at.slice(0, 5) < a.ends_at.slice(0, 5);
  for (let i = 0; i < active.length; i++) {
    const a = active[i]!;
    for (const b of active.slice(i + 1))
      if (overlap(a, b))
        result.push({
          period_number: a.period_number,
          other_period: b.period_number,
          class_name: names.get(classId) ?? "This class",
          type: "class",
        });
    for (const b of others) {
      if (!overlap(a, b)) continue;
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
        a.room.trim().toLowerCase() === b.room.trim().toLowerCase()) &&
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
    }>`SELECT DISTINCT date FROM day_plans WHERE school_id=${schoolId}::uuid AND published_version IS NOT NULL AND date>=(SELECT (now() AT TIME ZONE timezone)::date FROM schools WHERE id=${schoolId}::uuid)`.execute(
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
          )
        ).length
      )
        throw new BadRequestException(
          `This weekly change conflicts with a published day plan on ${date}. Revise that day's plan first.`,
        );
  }
}
