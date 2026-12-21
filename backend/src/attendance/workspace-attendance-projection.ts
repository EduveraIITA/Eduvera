import { sql } from "kysely";
import { effectiveTeacherSchedule } from "../day-plans/schedule.js";
import { attendanceWorkPlaceJoin, attendanceWorkPlaceLabel } from "./attendance-work-place.js";
import { attendanceWorkspaceRows, type AttendanceClassWorkspace } from "./attendance-workspace.js";

export interface WorkspaceAttendanceClock { date: string; academic_mode: "daily_class" | "scheduled_session" | "none" }
export interface SubjectAttendanceCandidate {
  id: string; entity_id: string|null; source_date: string; title:string; detail:string;
  teacher_eligible:boolean; principal_eligible:boolean;
  due_at: Date|string; escalates_at: Date|string; occurs_at:Date|string; created_at:Date|string|null;
  subject_label:string; period_number:number; grade:string; section:string; source_ends_at:Date|string;
}

/** Current exact unfinished register candidates. One relation supplies both
 * the due Work items and the next hidden submission/escalation threshold. */
export function subjectAttendanceCandidates(schoolId:string,userId:string,now:Date,teacher:boolean,principal:boolean,campusId?:string) {
  return sql<SubjectAttendanceCandidate>`
      WITH dates AS (
        SELECT candidate::date AS date FROM generate_series(
          (${now}::timestamptz AT TIME ZONE 'UTC')::date-1,
          (${now}::timestamptz AT TIME ZONE 'UTC')::date+1,interval '1 day') candidate
      ), policy AS (
        SELECT COALESCE(rule.attendance_academic_mode,'scheduled_session') AS academic_mode,
          COALESCE(rule.attendance_session_close_after_minutes,30)::int AS close_after_minutes,
          COALESCE(rule.attendance_overdue_escalation_minutes,60)::int AS escalation_minutes
        FROM schools school LEFT JOIN institution_operating_rules rule ON rule.school_id=school.id
        WHERE school.id=${schoolId}::uuid
      )
      SELECT COALESCE(register.id::text,slot.id::text) AS id,register.id AS entity_id,dates.date::text AS source_date,
        concat_ws(' · ',COALESCE(subject.name,NULLIF(slot.title,''),'Subject'),academic_class_label(section.cohort_kind,section.grade,section.section)) AS title,
        concat(to_char(slot.starts_at,'HH24:MI'),'–',to_char(slot.ends_at,'HH24:MI'),
          CASE WHEN register.id IS NULL OR register.revision=0 THEN ' · not started' ELSE ' · unfinished' END)::text AS detail,
        (${teacher} AND slot.teacher_user_id=${userId}::uuid) AS teacher_eligible,
        ${principal}::boolean AS principal_eligible,
        due_window.closes_at AS due_at,
        clock.starts_at AS occurs_at,
        register.created_at,
        due_window.closes_at+make_interval(mins=>policy.escalation_minutes) AS escalates_at,
        COALESCE(CASE WHEN retained_campus.id IS NOT DISTINCT FROM work_campus.id THEN ${attendanceWorkPlaceLabel}
          ELSE retained_campus.name END,academic_class_label(section.cohort_kind,section.grade,section.section)) AS subject_label,
        slot.period_number,section.grade,section.section,clock.ends_at AS source_ends_at
      FROM policy
      JOIN schools school ON school.id=${schoolId}::uuid
      CROSS JOIN dates
      CROSS JOIN LATERAL (${effectiveTeacherSchedule(schoolId,sql`dates.date`)}) slot
      JOIN class_sections section ON section.id=slot.class_section_id AND section.school_id=${schoolId}::uuid
      LEFT JOIN subjects subject ON subject.id=slot.subject_id AND subject.school_id=${schoolId}::uuid
      LEFT JOIN attendance_session_registers register ON register.school_id=${schoolId}::uuid
        AND register.session_date=dates.date AND register.schedule_slot_id=slot.id
      ${attendanceWorkPlaceJoin(sql`school.id`, sql`section.id`, sql`dates.date`, sql`slot.space_id`)}
      CROSS JOIN LATERAL (SELECT
        CASE WHEN register.id IS NULL THEN slot.effective_starts_at ELSE
          COALESCE((register.operating_clock->>'starts_at')::timestamptz,(dates.date+register.starts_at) AT TIME ZONE school.timezone) END AS starts_at,
        CASE WHEN register.id IS NULL THEN slot.effective_ends_at ELSE
          COALESCE((register.operating_clock->>'ends_at')::timestamptz,(dates.date+register.ends_at) AT TIME ZONE school.timezone) END AS ends_at,
        CASE WHEN register.id IS NULL THEN slot.effective_timezone ELSE
          COALESCE(register.operating_clock->>'timezone',school.timezone) END AS timezone,
        CASE WHEN register.operating_clock IS NOT NULL THEN (register.operating_clock->>'campus_id')::uuid
          WHEN register.id IS NULL AND slot.operating_timezone IS NOT NULL THEN slot.operating_campus_id
          ELSE work_campus.id END AS campus_id) clock
      LEFT JOIN institution_campuses retained_campus ON retained_campus.school_id=school.id AND retained_campus.id=clock.campus_id
      LEFT JOIN LATERAL (SELECT rule.closes_after_minutes FROM campus_qr_attendance_rule_revisions rule
        WHERE rule.school_id=school.id AND rule.campus_id=clock.campus_id ORDER BY rule.revision DESC LIMIT 1) branch ON true
      CROSS JOIN LATERAL (SELECT clock.ends_at + make_interval(mins=>COALESCE(branch.closes_after_minutes,policy.close_after_minutes)) AS closes_at) due_window
      WHERE policy.academic_mode='scheduled_session' AND slot.slot_type='class'
        ${campusId ? sql`AND (clock.campus_id IS NULL OR clock.campus_id=${campusId}::uuid)` : sql``}
        AND slot.subject_id IS NOT NULL AND NOT slot.cancelled
        AND COALESCE(register.state,'draft') NOT IN ('submitted','locked')
        AND dates.date=(${now}::timestamptz AT TIME ZONE clock.timezone)::date
        AND (${principal} OR (${teacher} AND slot.teacher_user_id=${userId}::uuid))
      ORDER BY clock.ends_at,section.grade,section.section,slot.period_number
    `;
}

export interface WorkspaceAttendanceFacts {
  clock: WorkspaceAttendanceClock;
  teacherClasses: AttendanceClassWorkspace[];
  principalClasses: AttendanceClassWorkspace[];
  subjectCandidates: SubjectAttendanceCandidate[];
}

/** Specialize the expensive attendance relations to the observed institution
 * mode. The actual mode is returned with the facts so a concurrent policy
 * change can be reconciled against the current owner relation. */
export function workspaceAttendanceFacts(schoolId:string,userId:string,at:Date,date:string,teacher:boolean,principal:boolean,campusId?:string,mode?:WorkspaceAttendanceClock["academic_mode"]) {
  const empty=sql`'[]'::jsonb`;
  const classes=(role:"staff"|"admin",daily:boolean)=>sql`(SELECT COALESCE(jsonb_agg(item ORDER BY starts_at NULLS LAST,grade,section),'[]'::jsonb)
    FROM (${attendanceWorkspaceRows(schoolId,userId,role,date,daily,at)}) item)`;
  const teacherClasses=teacher&&(!mode||mode==="daily_class")
    ? sql`CASE WHEN (SELECT academic_mode FROM clock)='daily_class' THEN ${classes("staff",true)} ELSE ${empty} END` : empty;
  const principalClasses=!principal ? empty : mode
    ? sql`CASE WHEN (SELECT academic_mode FROM clock)=${mode} THEN ${classes("admin",mode==="daily_class")} ELSE ${empty} END`
    : sql`CASE WHEN (SELECT academic_mode FROM clock)='daily_class' THEN ${classes("admin",true)} ELSE ${classes("admin",false)} END`;
  const subjectCandidates=(teacher||principal)&&(!mode||mode==="scheduled_session")
    ? sql`CASE WHEN (SELECT academic_mode FROM clock)='scheduled_session' THEN
      (SELECT COALESCE(jsonb_agg(item ORDER BY source_ends_at,grade,section,period_number),'[]'::jsonb)
        FROM (${subjectAttendanceCandidates(schoolId,userId,at,teacher,principal,campusId)}) item)
      ELSE ${empty} END` : empty;
  return sql<WorkspaceAttendanceFacts>`WITH clock AS (
    SELECT ${date}::text AS date,COALESCE(rule.attendance_academic_mode,'scheduled_session') AS academic_mode
    FROM schools school LEFT JOIN institution_operating_rules rule ON rule.school_id=school.id WHERE school.id=${schoolId}::uuid
  ) SELECT (SELECT to_jsonb(clock) FROM clock) AS clock,
    ${teacherClasses} AS "teacherClasses",${principalClasses} AS "principalClasses",${subjectCandidates} AS "subjectCandidates"`;
}

export function hydrateAttendanceClasses(rows: readonly AttendanceClassWorkspace[]) {
  return rows.map(row=>({
    ...row,
    ...(row.daily_occurs_at ? {daily_occurs_at:new Date(row.daily_occurs_at)} : {}),
    ...(row.submission_due_at ? {submission_due_at:new Date(row.submission_due_at)} : {}),
    ...(row.submission_escalates_at ? {submission_escalates_at:new Date(row.submission_escalates_at)} : {}),
  }));
}

export function nextAttendanceTransition(facts:WorkspaceAttendanceFacts,at:Date,campusId?:string):string|null {
  let next=Infinity;
  const consider=(value:Date|string|undefined)=>{
    if(value){const time=new Date(value).getTime();if(time>at.getTime()&&time<next)next=time;}
  };
  for (const row of facts.subjectCandidates) {
    if(row.teacher_eligible)consider(row.due_at);
    if(row.principal_eligible)consider(row.escalates_at);
  }
  if(facts.clock.academic_mode==="daily_class") for(const [rows,principal] of [[facts.teacherClasses,false],[facts.principalClasses,true]] as const) {
    for(const row of rows) {
      if(campusId&&row.campus_id&&row.campus_id!==campusId)continue;
      if(!row.can_mark||["submitted","locked"].includes(row.submission_status))continue;
      if(principal&&row.submission_status!=="not_started"&&(!row.instructional||!row.submission_authorized))continue;
      consider(principal?row.submission_escalates_at:row.submission_due_at);
    }
  }
  return Number.isFinite(next)?new Date(next).toISOString():null;
}
