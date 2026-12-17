import { sql } from "kysely";
import { effectiveTeacherSchedule, publishedPeriodClockJoins } from "../day-plans/schedule.js";
import { staffLeaveInterval } from "./staff-leave-impact.query.js";

/** Resolve a coverage task against the exact published occurrence on its duty date.
 * The query has a tenant-qualified schools row aliased as school. */
export function coverageTaskClockJoins(alias: "task" | "cover") {
  const task = sql.table(alias);
  const source = sql.table(`${alias}_source`);
  const clock = sql.table(`${alias}_clock`);
  return sql`LEFT JOIN LATERAL (
    SELECT accepted.clock
    FROM planned_school_schedule_v2(${task}.school_id,${task}.duty_date) schedule
    ${publishedPeriodClockJoins(sql.ref(`${alias}.school_id`), sql.ref(`${alias}.duty_date`))}
    WHERE ${task}.source_schedule_id IS NOT NULL AND schedule.id=${task}.source_schedule_id
      AND schedule.class_section_id=${task}.class_section_id AND schedule.period_number=${task}.period_number
      AND schedule.starts_at=${task}.starts_at AND schedule.ends_at=${task}.ends_at AND NOT schedule.cancelled
  ) ${source} ON true
  CROSS JOIN LATERAL (SELECT
    COALESCE((${source}.clock->>'starts_at')::timestamptz,
      (${task}.duty_date+COALESCE(${task}.starts_at,time '00:00')) AT TIME ZONE school.timezone) AS starts_at,
    COALESCE((${source}.clock->>'ends_at')::timestamptz,
      (${task}.duty_date+COALESCE(${task}.ends_at,${task}.starts_at,time '23:59')) AT TIME ZONE school.timezone) AS ends_at
  ) ${clock}`;
}

/** Shared by manual assignment, configured routing and the acceptance recheck.
 * An untimed obligation checks the institution date for leave. */
export function coverageConflictChecks(includeOffered: boolean) {
  const timed = sql`task.starts_at IS NOT NULL AND task.ends_at IS NOT NULL`;
  const leave = sql`EXISTS(
    SELECT 1 FROM staff_leave_requests leave
    CROSS JOIN LATERAL (SELECT ${staffLeaveInterval(sql.ref("leave.starts_on"),sql.ref("leave.ends_on"),sql.ref("leave.portion"))} AS interval) leave_window
    WHERE leave.school_id=task.school_id AND leave.staff_profile_id=profile.id AND leave.status='approved'
      AND leave.starts_on<=CASE WHEN ${timed} THEN (task_clock.ends_at AT TIME ZONE school.timezone)::date ELSE task.duty_date END
      AND leave.ends_on>=CASE WHEN ${timed} THEN (task_clock.starts_at AT TIME ZONE school.timezone)::date ELSE task.duty_date END
      AND (NOT (${timed}) OR (
        lower(leave_window.interval)<task_clock.ends_at
        AND upper(leave_window.interval)>task_clock.starts_at
      ))
  )`;
  const schedule = sql`(${timed}) AND EXISTS(
    SELECT 1 FROM generate_series(-2,2) AS nearby(days)
    CROSS JOIN LATERAL (SELECT task.duty_date+nearby.days AS date) lesson_day
    CROSS JOIN LATERAL (${effectiveTeacherSchedule(sql.ref("task.school_id"), sql.ref("lesson_day.date"))}) schedule
    WHERE schedule.teacher_user_id=profile.user_id AND NOT schedule.cancelled
      AND (nearby.days<>0 OR schedule.id IS DISTINCT FROM task.source_schedule_id)
      AND schedule.effective_starts_at<task_clock.ends_at AND schedule.effective_ends_at>task_clock.starts_at
  )`;
  const cover = sql`(${timed}) AND EXISTS(
    SELECT 1 FROM staff_coverage_tasks cover
    ${coverageTaskClockJoins("cover")}
    WHERE cover.school_id=task.school_id AND cover.replacement_staff_profile_id=profile.id AND cover.id<>task.id
      AND cover.duty_date BETWEEN task.duty_date-2 AND task.duty_date+2
      AND (cover.status='accepted' OR (${includeOffered} AND cover.status='offered'))
      AND cover.starts_at IS NOT NULL AND cover.ends_at IS NOT NULL
      AND cover_clock.starts_at<task_clock.ends_at AND cover_clock.ends_at>task_clock.starts_at
  )`;
  return { leave, schedule, cover };
}

export function staffCoverageConflicts(schoolId: string, taskId: string, profileId: string, includeOffered: boolean) {
  const conflicts = coverageConflictChecks(includeOffered);
  return sql<{ leave: boolean; schedule: boolean; cover: boolean }>`SELECT
    (${conflicts.leave}) AS leave, (${conflicts.schedule}) AS schedule, (${conflicts.cover}) AS cover
    FROM staff_coverage_tasks task
    JOIN schools school ON school.id=task.school_id
    JOIN staff_profiles profile ON profile.school_id=task.school_id AND profile.id=${profileId}::uuid
    ${coverageTaskClockJoins("task")}
    WHERE task.school_id=${schoolId}::uuid AND task.id=${taskId}::uuid`;
}

export function coverageActivityWindow(schoolId: string, taskId: string) {
  return sql<{ from: string; until: string; starts_at: Date; ends_at: Date }>`SELECT
    ((task_clock.starts_at AT TIME ZONE 'UTC')::date-1)::text AS "from",
    ((task_clock.ends_at AT TIME ZONE 'UTC')::date+1)::text AS until,
    task_clock.starts_at,task_clock.ends_at
    FROM staff_coverage_tasks task
    JOIN schools school ON school.id=task.school_id
    ${coverageTaskClockJoins("task")}
    WHERE task.school_id=${schoolId}::uuid AND task.id=${taskId}::uuid
      AND task.starts_at IS NOT NULL AND task.ends_at IS NOT NULL`;
}

/** Class substitutions already feed the effective timetable. Operational
 * cover has its own accepted task and no corresponding lesson. */
export function acceptedOperationalCoverWindows(schoolId: string, personIds: string[], from: string, until: string) {
  return sql<{ person_id: string; starts_at: Date; ends_at: Date }>`SELECT
    profile.person_id,task_clock.starts_at,task_clock.ends_at
    FROM staff_coverage_tasks task
    JOIN schools school ON school.id=task.school_id
    JOIN staff_profiles profile ON profile.school_id=task.school_id AND profile.id=task.replacement_staff_profile_id
    ${coverageTaskClockJoins("task")}
    WHERE task.school_id=${schoolId}::uuid AND profile.person_id=ANY(${personIds}::uuid[])
      AND task.status='accepted' AND task.source_schedule_id IS NULL
      AND task.starts_at IS NOT NULL AND task.ends_at IS NOT NULL
      AND task.duty_date BETWEEN (${from}::timestamptz AT TIME ZONE school.timezone)::date
        AND (${until}::timestamptz AT TIME ZONE school.timezone)::date
      AND task_clock.starts_at<${until}::timestamptz AND task_clock.ends_at>${from}::timestamptz`;
}
