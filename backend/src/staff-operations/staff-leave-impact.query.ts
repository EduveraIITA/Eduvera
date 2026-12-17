import { sql, type RawBuilder } from "kysely";
import { publishedPeriodClockJoins } from "../day-plans/schedule.js";

/** One source selection for preview and approval. These are the existing Staff
 * coverage semantics; this read does not invent a second calendar or duty plan. */
export interface StaffLeaveCoverageWindow {
  school_id: string | RawBuilder<unknown>;
  staff_profile_id: string | RawBuilder<unknown>;
  teacher_user_id: string | null | RawBuilder<unknown>;
  starts_on: string | RawBuilder<unknown>;
  ends_on: string | RawBuilder<unknown>;
  portion: string | RawBuilder<unknown>;
}

function leaveWindowStart(date: StaffLeaveCoverageWindow["starts_on"], portion: StaffLeaveCoverageWindow["portion"]) {
  return sql`(${date}::date + CASE WHEN ${portion}='second_half' THEN time '12:00' ELSE time '00:00' END) AT TIME ZONE school.timezone`;
}

function leaveWindowEnd(date: StaffLeaveCoverageWindow["ends_on"], portion: StaffLeaveCoverageWindow["portion"]) {
  return sql`(CASE WHEN ${portion}='first_half' THEN ${date}::date + time '12:00' ELSE (${date}::date+1)::timestamp END) AT TIME ZONE school.timezone`;
}

export function staffLeaveScheduleSources(input: StaffLeaveCoverageWindow) {
  // Site and institution clocks can be over 24 hours apart. Check the two
  // neighbouring source dates at each end before comparing the actual instants.
  const day = sql`lesson_day.date`;
  return sql`SELECT schedule.*,lesson_day.date AS duty_date,accepted.clock->>'timezone' AS time_zone
    FROM schools school
    CROSS JOIN LATERAL generate_series(-2,${input.ends_on}::date-${input.starts_on}::date+2) AS offsets(days)
    CROSS JOIN LATERAL (SELECT ${input.starts_on}::date+offsets.days AS date) lesson_day
    CROSS JOIN LATERAL planned_school_schedule_v2(school.id,lesson_day.date) schedule
    ${publishedPeriodClockJoins(sql.ref("school.id"),day)}
    CROSS JOIN LATERAL (SELECT
      ${leaveWindowStart(input.starts_on,input.portion)} AS starts_at,
      ${leaveWindowEnd(input.ends_on,input.portion)} AS ends_at) leave_window
    WHERE school.id=${input.school_id}::uuid AND schedule.teacher_user_id=${input.teacher_user_id}::uuid
      AND schedule.slot_type='class' AND NOT schedule.cancelled
      AND COALESCE((accepted.clock->>'starts_at')::timestamptz,
        (lesson_day.date+schedule.starts_at) AT TIME ZONE school.timezone)<leave_window.ends_at
      AND COALESCE((accepted.clock->>'ends_at')::timestamptz,
        (lesson_day.date+schedule.ends_at) AT TIME ZONE school.timezone)>leave_window.starts_at`;
}

export function staffLeaveResponsibilitySources(input: StaffLeaveCoverageWindow) {
  return sql`SELECT assignment.id,assignment.school_id,assignment.staff_profile_id,assignment.class_section_id,assignment.subject_id,
      assignment.starts_on AS duty_date,assignment.starts_at,assignment.ends_at,assignment.location,assignment.revision,
      type.name||CASE WHEN assignment.scope_label='' THEN '' ELSE ' · '||assignment.scope_label END AS title
    FROM staff_responsibility_assignments assignment
    JOIN staff_responsibility_types type ON type.id=assignment.responsibility_type_id
    WHERE assignment.school_id=${input.school_id}::uuid
      AND assignment.staff_profile_id=${input.staff_profile_id}::uuid
      AND assignment.status='active' AND type.scope_kind IN ('event','scheduled_duty')
      AND assignment.starts_on BETWEEN ${input.starts_on}::date AND ${input.ends_on}::date
      AND (${input.portion}='full_day' OR assignment.starts_at IS NULL
        OR (${input.portion}='first_half' AND assignment.starts_at<time '12:00')
        OR (${input.portion}='second_half' AND assignment.starts_at>=time '12:00'))`;
}

export function staffLeaveAffectedCount(input: StaffLeaveCoverageWindow) {
  return sql<{ affected: number }>`SELECT ((SELECT count(*) FROM (${staffLeaveScheduleSources(input)}) schedule)
    + (SELECT count(*) FROM (${staffLeaveResponsibilitySources(input)}) assignment))::int AS affected`;
}

/** Bounded detail for the exact same sources used by counts and approval. The
 * caller owns person/request authorization and the 93-day window limit. */
export function staffLeaveAffectedWork(input: StaffLeaveCoverageWindow) {
  return sql<{ id: string; kind: "class" | "duty"; date: string; starts_at: string | null; ends_at: string | null;
    title: string; location: string; time_zone: string | null; class_label: string | null; source_kind: string; source_id: string; source_revision: number | null;
    source_version: number | null; total: number }>`WITH affected AS (
    SELECT concat('class:',schedule.duty_date::text,':',schedule.id::text) AS id,'class'::text AS kind,
      schedule.duty_date::text AS date,schedule.starts_at::text,schedule.ends_at::text,schedule.title,schedule.room::text AS location,schedule.time_zone,
      CASE WHEN section.id IS NULL THEN NULL ELSE btrim(concat_ws(' ',section.grade,section.section)) END AS class_label,
      schedule.source_kind,schedule.source_record_id::text AS source_id,schedule.source_revision,schedule.source_version
    FROM (${staffLeaveScheduleSources(input)}) schedule
    LEFT JOIN class_sections section ON section.school_id=${input.school_id}::uuid AND section.id=schedule.class_section_id
    UNION ALL
    SELECT concat('duty:',assignment.id::text),'duty'::text,assignment.duty_date::text,assignment.starts_at::text,assignment.ends_at::text,
      assignment.title,assignment.location,NULL::text,NULL::text,'staff_responsibility_assignment'::text,assignment.id::text,assignment.revision,NULL::integer
    FROM (${staffLeaveResponsibilitySources(input)}) assignment
  ) SELECT *,count(*) OVER()::int AS total FROM affected ORDER BY date,starts_at NULLS LAST,title,id LIMIT 100`;
}

/** Approved leave is dated in the institution clock, with noon as the existing
 * Staff half-day boundary. Availability checks compare the resulting instants. */
export function approvedStaffLeaveWindows(schoolId: string, personIds: string[], from: string, until: string) {
  return sql<{ person_id: string; label: string; starts_at: Date; ends_at: Date }>`
    SELECT profile.person_id,concat_ws(' ',person.first_name,NULLIF(person.last_name,'')) AS label,
      ${leaveWindowStart(sql.ref("leave.starts_on"),sql.ref("leave.portion"))} AS starts_at,
      ${leaveWindowEnd(sql.ref("leave.ends_on"),sql.ref("leave.portion"))} AS ends_at
    FROM staff_leave_requests leave
    JOIN staff_profiles profile ON profile.id=leave.staff_profile_id AND profile.school_id=leave.school_id
    JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
    JOIN schools school ON school.id=leave.school_id
    WHERE leave.school_id=${schoolId}::uuid AND leave.status='approved' AND profile.person_id=ANY(${personIds}::uuid[])
      AND leave.starts_on<=(${until}::timestamptz AT TIME ZONE school.timezone)::date
      AND leave.ends_on>=(${from}::timestamptz AT TIME ZONE school.timezone)::date
    ORDER BY starts_at,profile.person_id,leave.id`;
}
