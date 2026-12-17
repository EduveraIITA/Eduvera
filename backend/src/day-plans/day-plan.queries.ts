import { sql } from "kysely";
import { BadRequestException } from "@nestjs/common";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { AuthUser } from "../common/request.js";
import type { PlanDb } from "./contracts.js";
import { authorize, dayContext, getPlan, periods, scheduledStaffPeople } from "./repository.js";
import { dailyPlanClocks, effectiveSchedule, effectiveTeacherSchedule, scheduleConflicts, type ScheduleConflict } from "./schedule.js";
import { campusTeachingClosureIssue } from "./operating-clocks.js";
import { dayPlanTermIssues } from "./campus-term-impact.js";
import { classCampusView } from '../common/class-campus-view.js';
import { planningPlaces } from '../common/campus-place-trail.js';
import { timetableCampusChoices, timetablePeriodCampus } from '../common/timetable-period-campus.js';
export async function planDetail(
  db: PlanDb,
  user: AuthUser,
  schoolId: string,
  id: string,
) {
  await authorize(db, user, schoolId, "admin");
  const plan = await getPlan(db, schoolId, id);
  const versions = (
    await sql<{
      version: number;
      state: string;
      notice: string;
      reason: string;
      created_at: Date;
      published_at: Date | null;
      author: string;
    }>`SELECT v.*,concat_ws(' ',u.first_name,u.last_name) AS author FROM day_plan_versions v JOIN users u ON u.id=v.created_by WHERE v.plan_id=${id}::uuid ORDER BY v.version DESC`.execute(
      db,
    )
  ).rows;
  const selected = plan.draft_version ?? plan.published_version;
  const rows = selected ? await periods(db, id, selected) : [];
  const published = plan.published_version
    ? await periods(db, id, plan.published_version)
    : [];
  const effective = await effectiveSchedule(db, schoolId, plan.date);
  let termWindowIssues: Awaited<ReturnType<typeof dayPlanTermIssues>> = [];
  let clockIssue: string | undefined;
  let presented = rows;
  let conflicts: ScheduleConflict[] = [];
  if (plan.draft_version) {
    try {
      const clocks = await dailyPlanClocks(db, schoolId, plan.date, plan.class_section_id, rows, effective, plan.planning_campus_id);
      termWindowIssues = await dayPlanTermIssues(db, plan, rows,
        effective.filter(row => row.class_section_id === plan.class_section_id), clocks);
      presented = rows.map(row => ({ ...row, operating_clock: clocks.get(row.period_number) ?? null }));
      clockIssue = await campusTeachingClosureIssue(db, schoolId, plan.date, rows, clocks);
      conflicts = await scheduleConflicts(db, schoolId, plan.date, plan.class_section_id, rows, clocks);
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      clockIssue = error.message;
    }
  }
  return {
    ...plan,
    versions,
    selected_version: selected,
    periods: presented,
    published_periods: published,
    term_window_issues: termWindowIssues,
    context: await dayContext(db, schoolId, plan.date, plan.class_section_id, plan.planning_campus_id),
    ...(clockIssue ? { clock_issue: clockIssue } : {}),
    conflicts,
  };
}
export async function planOptions(
  db: PlanDb,
  user: AuthUser,
  schoolId: string,
  date: string,
) {
  await authorize(db, user, schoolId, "admin");
  const classes = (
    await sql<{
      id: string;
      name: string;
      room_number: string;
      term_id: string | null;
      term_ambiguous: boolean;
      plan_id: string | null;
      revision: number | null;
      draft_version: number | null;
      published_version: number | null;
      unresolved: number;
    }>`SELECT cs.id,academic_class_label(cs.cohort_kind,cs.grade,cs.section) AS name,cs.room_number,COALESCE(d.term_id,period.term_id) AS term_id,COALESCE(period.ambiguous,false) AS term_ambiguous,d.id AS plan_id,d.revision,d.draft_version,d.published_version,
    (SELECT count(*)::int FROM day_plan_periods p WHERE p.plan_id=d.id AND p.version=d.published_version AND NOT p.cancelled AND p.coverage_status IN ('unassigned','pending','declined')) AS unresolved
    FROM class_sections cs
    LEFT JOIN day_plans d ON d.school_id=cs.school_id AND d.class_section_id=cs.id AND d.date=${date}::date
    LEFT JOIN LATERAL (
      SELECT CASE WHEN count(*)=1 THEN (array_agg(term_id))[1] END AS term_id, count(*)>1 AS ambiguous
      FROM academic_class_teaching_period_candidates(cs.school_id,cs.id,${date}::date)
    ) period ON d.id IS NULL
    WHERE cs.school_id=${schoolId}::uuid AND (COALESCE(d.term_id,period.term_id) IS NOT NULL OR period.ambiguous)
    ORDER BY cs.grade,cs.section`.execute(
      db,
    )
  ).rows;
  const teachers = (
    await sql<{
      id: string;
      name: string;
    }>`SELECT m.user_id AS id,concat_ws(' ',u.first_name,u.last_name) AS name FROM school_memberships m JOIN users u ON u.id=m.user_id AND u.is_active WHERE m.school_id=${schoolId}::uuid AND m.role='staff' AND m.is_active ORDER BY u.first_name,u.last_name`.execute(
      db,
    )
  ).rows;
  const schedule = (
    await sql<{ teacher_person_id: string | null }>`SELECT e.id,e.class_section_id,e.term_id,e.weekday,e.period_number,e.starts_at,e.ends_at,e.title,
      e.slot_type,e.room,e.teacher_user_id,e.teacher_person_id,e.teacher_designation,e.subject_id,e.materials,e.cancelled,
      e.day_plan_id,e.plan_version,e.notice,e.coverage_status,e.space_id,
      CASE WHEN u.id IS NOT NULL THEN concat_ws(' ',u.first_name,u.last_name)
        WHEN person.id IS NOT NULL THEN concat_ws(' ',person.first_name,NULLIF(person.last_name,'')) END AS teacher_name,
      0 AS response_revision,'' AS response_note,NULL AS response_source,NULL AS responded_at
      FROM (${effectiveTeacherSchedule(schoolId,date)}) e
      LEFT JOIN users u ON u.id=e.teacher_user_id
      LEFT JOIN school_people person ON person.id=e.teacher_person_id AND person.school_id=${schoolId}::uuid
      ORDER BY e.starts_at,e.period_number`.execute(db)
  ).rows;
  const draftedPeople = (await sql<{ teacher_person_id: string }>`SELECT DISTINCT period.teacher_person_id
      FROM day_plans plan JOIN day_plan_periods period ON period.plan_id=plan.id AND period.version=plan.draft_version
      WHERE plan.school_id=${schoolId}::uuid AND plan.date=${date}::date AND period.teacher_person_id IS NOT NULL`.execute(db)).rows;
  const retainedPeople = [...schedule, ...draftedPeople].flatMap(period => period.teacher_person_id ? [period.teacher_person_id] : []);
  const scheduleSources = (
    await sql<{ id:string; class_section_id:string; term_id:string; revision:number; starts_on:string; ends_on:string }>`
      SELECT DISTINCT ON(version.class_section_id,version.term_id)
        version.id,version.class_section_id,version.term_id,version.revision,version.starts_on,version.ends_on
      FROM schedule_versions version
      WHERE version.school_id=${schoolId}::uuid AND version.state='published' AND version.planning_origin='academic'
        AND ${date}::date BETWEEN version.starts_on AND version.ends_on
      ORDER BY version.class_section_id,version.term_id,version.baseline ASC,version.starts_on DESC
    `.execute(db)
  ).rows;
  const subjects = await db
    .selectFrom("subjects")
    .select(["id", "name"])
    .where("school_id", "=", schoolId)
    .orderBy("name")
    .execute();
  return {
    ...await classCampusView(db, schoolId, date, classes),
    supports_planning_campus: true,
    period_places: await planningPlaces(db, schoolId, 'school_period'),
    teachers,
    offline_teachers: await scheduledStaffPeople(db, schoolId, retainedPeople, true),
    subjects,
    schedule,
    schedule_sources: scheduleSources,
    context: await dayContext(db, schoolId, date),
  };
}
export async function teacherDay(
  db: PlanDb,
  user: AuthUser,
  schoolId: string,
  date: string,
) {
  await authorize(db, user, schoolId, "staff");
  const rows = (
    await sql<{ campus_id: string | null; campus_name: string | null }>`SELECT e.*,academic_class_label(c.cohort_kind,c.grade,c.section) AS class_name,p.response_revision,p.response_note,p.response_source,p.responded_at,
    period_campus.id AS campus_id,period_campus.name AS campus_name,
    CASE WHEN e.day_plan_id IS NOT NULL THEN d.owner_id ELSE NULL END AS owner_id,
    CASE WHEN owner.id IS NOT NULL THEN concat_ws(' ',owner.first_name,owner.last_name) ELSE NULL END AS owner_name,
    CASE WHEN e.slot_type='class' AND NOT e.cancelled AND e.coverage_status IN ('accepted','not_required')
      AND (staff_has_class_permission(${schoolId}::uuid,${user.id}::uuid,'learning.sessions.manage',e.class_section_id,
          (${executionNow()}::timestamptz AT TIME ZONE (SELECT timezone FROM schools WHERE id=${schoolId}::uuid))::date)
        OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,'learning.sessions.manage','institution',${schoolId}::uuid,
          (${executionNow()}::timestamptz AT TIME ZONE (SELECT timezone FROM schools WHERE id=${schoolId}::uuid))::date))
      THEN concat('/areas/timetable/session?date=',${date}::text,'&class_section_id=',e.class_section_id::text,'&period_number=',e.period_number::text)
      ELSE NULL END AS teaching_session_href
    FROM (${effectiveTeacherSchedule(schoolId,date)}) e JOIN class_sections c ON c.id=e.class_section_id
    LEFT JOIN day_plan_periods p ON p.id=e.id LEFT JOIN day_plans d ON d.id=e.day_plan_id LEFT JOIN users owner ON owner.id=d.owner_id
    ${timetablePeriodCampus(schoolId, sql`${date}::date`, 'e')}
    WHERE e.teacher_user_id=${user.id}::uuid ORDER BY e.starts_at,e.period_number`.execute(
      db,
    )
  ).rows;
  const scheduleSources = (
    await sql<{ id:string; class_section_id:string; term_id:string; revision:number; starts_on:string; ends_on:string }>`
      SELECT DISTINCT ON(version.class_section_id,version.term_id)
        version.id,version.class_section_id,version.term_id,version.revision,version.starts_on,version.ends_on
      FROM schedule_versions version
      JOIN schedule_periods period ON period.version_id=version.id
      WHERE version.school_id=${schoolId}::uuid AND version.state='published' AND version.planning_origin='academic'
        AND ${date}::date BETWEEN version.starts_on AND version.ends_on
        AND period.teacher_user_id=${user.id}::uuid
      ORDER BY version.class_section_id,version.term_id,version.baseline ASC,version.starts_on DESC
    `.execute(db)
  ).rows;
  return { date, periods: rows, campuses: timetableCampusChoices(rows), schedule_sources: scheduleSources, context: await dayContext(db, schoolId, date) };
}

export async function teacherSummary(
  db: PlanDb,
  user: AuthUser,
  schoolId: string,
  start: string,
  end: string,
  campusId?: string,
) {
  await authorize(db, user, schoolId, "staff");
  type Day = {
      date: string;
      periods: number;
      classes: number;
      pending: number;
      accepted: number;
      declined: number;
      cancelled: number;
  };
  const projected = (await sql<{ days: Day[]; campuses: Array<{ id: string; name: string }> }>`WITH days AS (
      SELECT generate_series(${start}::date,${end}::date,'1 day')::date AS day
    ), assignments AS MATERIALIZED (
      SELECT d.day,e.id,e.class_section_id,e.cancelled,e.coverage_status,period_campus.id AS campus_id,period_campus.name AS campus_name
      FROM days d CROSS JOIN LATERAL (
        SELECT * FROM effective_school_schedule(${schoolId}::uuid,d.day) WHERE teacher_user_id=${user.id}::uuid
      ) e
      ${timetablePeriodCampus(schoolId, sql`d.day`, 'e')}
    ), dated AS (
      SELECT d.day::text AS date,
        count(e.id) FILTER (WHERE NOT e.cancelled)::int AS periods,
        count(DISTINCT e.class_section_id) FILTER (WHERE e.id IS NOT NULL AND NOT e.cancelled)::int AS classes,
        count(e.id) FILTER (WHERE e.coverage_status='pending' AND NOT e.cancelled)::int AS pending,
        count(e.id) FILTER (WHERE e.coverage_status='accepted' AND NOT e.cancelled)::int AS accepted,
        count(e.id) FILTER (WHERE e.coverage_status='declined' AND NOT e.cancelled)::int AS declined,
        count(e.id) FILTER (WHERE e.cancelled)::int AS cancelled
      FROM days d LEFT JOIN assignments e ON e.day=d.day AND (${campusId ?? null}::uuid IS NULL OR e.campus_id=${campusId ?? null}::uuid)
      GROUP BY d.day
    )
    SELECT (SELECT jsonb_agg(dated ORDER BY date) FROM dated) AS days,
      COALESCE((SELECT jsonb_agg(campus ORDER BY name,id) FROM (
        SELECT DISTINCT campus_id AS id,campus_name AS name FROM assignments WHERE campus_id IS NOT NULL
      ) campus),'[]'::jsonb) AS campuses`.execute(db)).rows[0]!;
  const { days, campuses } = projected;
  const totals = days.reduce(
    (sum, day) => ({
      periods: sum.periods + day.periods,
      classes: sum.classes + day.classes,
      pending: sum.pending + day.pending,
      accepted: sum.accepted + day.accepted,
      declined: sum.declined + day.declined,
      cancelled: sum.cancelled + day.cancelled,
    }),
    {
      periods: 0,
      classes: 0,
      pending: 0,
      accepted: 0,
      declined: 0,
      cancelled: 0,
    },
  );
  return { start, end, days, totals, campuses, campus_id: campusId ?? null };
}

export async function adminSummary(
  db: PlanDb,
  user: AuthUser,
  schoolId: string,
  start: string,
  end: string,
  classSectionId?: string,
) {
  await authorize(db, user, schoolId, "admin");
  const classFilter = classSectionId
    ? sql`AND class_section_id=${classSectionId}::uuid`
    : sql``;
  const days = (
    await sql<{
      date: string;
      periods: number;
      classes: number;
      pending: number;
      accepted: number;
      declined: number;
      cancelled: number;
    }>`WITH days AS (
      SELECT generate_series(${start}::date,${end}::date,'1 day')::date AS day
    )
    SELECT d.day::text AS date,
      count(e.id) FILTER (WHERE NOT e.cancelled)::int AS periods,
      count(DISTINCT e.class_section_id) FILTER (WHERE e.id IS NOT NULL AND NOT e.cancelled)::int AS classes,
      count(e.id) FILTER (WHERE e.coverage_status IN ('unassigned','pending','declined') AND NOT e.cancelled)::int AS pending,
      count(e.id) FILTER (WHERE e.coverage_status='accepted' AND NOT e.cancelled)::int AS accepted,
      count(e.id) FILTER (WHERE e.coverage_status='declined' AND NOT e.cancelled)::int AS declined,
      count(e.id) FILTER (WHERE e.cancelled)::int AS cancelled
    FROM days d
    LEFT JOIN LATERAL (
      SELECT * FROM effective_school_schedule(${schoolId}::uuid,d.day)
      WHERE true ${classFilter}
    ) e ON true
    GROUP BY d.day
    ORDER BY d.day`.execute(db)
  ).rows;
  const totals = days.reduce(
    (sum, day) => ({
      periods: sum.periods + day.periods,
      classes: sum.classes + day.classes,
      pending: sum.pending + day.pending,
      accepted: sum.accepted + day.accepted,
      declined: sum.declined + day.declined,
      cancelled: sum.cancelled + day.cancelled,
    }),
    { periods: 0, classes: 0, pending: 0, accepted: 0, declined: 0, cancelled: 0 },
  );
  return { start, end, days, totals };
}
