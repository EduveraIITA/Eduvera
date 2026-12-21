import { sql } from "kysely";
import { eventAttendanceWindowJoin, eventEntryHours, eventStaffHours } from "../operating-rules/campus-event-attendance-window.js";

type EventPortal = "teacher" | "principal";
interface EventActionFact {
  id:string; target_id?:string|null; title:string; detail:string; status_label:string;
  due_at:Date|string|null; occurs_at:Date|string|null; created_at:Date|string|null;
  urgent:boolean; subject_label:string|null; priority?:"urgent"|"high"|"normal"|null;
}
interface EventSessionCandidate extends EventActionFact {
  entry_at:Date|string; exit_at:Date|string; incomplete:number; checkout_pending:number; principal_assigned:boolean;
}
interface EventDutyCandidate extends EventActionFact {ends_at:Date|string}
export interface WorkspaceEventFacts {teacher:EventPortalFacts; principal:EventPortalFacts}
export interface EventPortalFacts {duties:EventDutyCandidate[]; sessions:EventSessionCandidate[]}

/** The same owner relation supplies Work and its exact temporal invalidation. */
export function eventSessionCandidates(schoolId:string,userId:string,at:Date,portal:EventPortal,campusId?:string) {
  const eventDay = sql`campus_permission_date(session.school_id,${at}::timestamptz)`;
  return sql<EventSessionCandidate>`
      SELECT session.id,event.id AS target_id,concat(event.title,' · ',session.title)::text AS title,
        concat(counts.recorded,'/',counts.roster_count,' recorded',
          CASE WHEN counts.checkout_pending>0 THEN ' · '||counts.checkout_pending||' awaiting checkout'
            WHEN counts.not_recorded>0 THEN ' · '||counts.not_recorded||' not recorded' ELSE '' END)::text AS detail,
        CASE WHEN session.ends_at<=${at}::timestamptz AND counts.incomplete>0 THEN 'Attendance incomplete'
          WHEN session.ends_at<=${at}::timestamptz THEN 'Ready to lock' ELSE 'Register open' END::text AS status_label,
        session.ends_at AS due_at,session.starts_at AS occurs_at,session.created_at,
        (session.ends_at<=${at}::timestamptz)::boolean AS urgent,
        CASE WHEN attendance_campus.id IS NOT NULL THEN concat_ws(' › ',attendance_campus.name,attendance_place.name)
          WHEN session.use_event_space THEN COALESCE(NULLIF(session.venue,''),NULLIF(event.venue,''))
          ELSE NULLIF(session.venue,'') END::text AS subject_label,
        CASE WHEN session.ends_at<=${at}::timestamptz THEN 'urgent' ELSE 'high' END::text AS priority,
        session.starts_at-make_interval(hours => ${eventEntryHours}) AS entry_at,
        session.ends_at+make_interval(hours => ${eventStaffHours}) AS exit_at,
        counts.incomplete AS incomplete,counts.checkout_pending AS checkout_pending,
        EXISTS(SELECT 1 FROM campus_event_staff assigned WHERE assigned.school_id=event.school_id
          AND assigned.event_id=event.id AND assigned.user_id=${userId}::uuid) AS principal_assigned
      FROM campus_event_sessions session
      JOIN campus_events event ON event.id=session.event_id AND event.school_id=session.school_id
      JOIN schools school ON school.id=event.school_id
      ${eventAttendanceWindowJoin}
      LEFT JOIN LATERAL (
        SELECT count(roster.student_id)::int AS roster_count,
          count(roster.student_id) FILTER(WHERE record.status IS NOT NULL AND record.status<>'not_recorded')::int AS recorded,
          count(roster.student_id) FILTER(WHERE record.status IS NULL OR record.status='not_recorded')::int AS not_recorded,
          count(roster.student_id) FILTER(WHERE session.attendance_mode='check_in_out' AND record.status IN ('present','late'))::int AS checkout_pending,
          count(roster.student_id) FILTER(WHERE record.status IS NULL OR record.status='not_recorded'
            OR (session.attendance_mode='check_in_out' AND record.status IN ('present','late')))::int AS incomplete
        FROM campus_event_session_participants roster
        LEFT JOIN campus_event_attendance_records record ON record.session_id=roster.session_id AND record.student_id=roster.student_id
        WHERE roster.session_id=session.id
      ) counts ON true
      WHERE session.school_id=${schoolId}::uuid AND event.status='published'
        ${campusId ? sql`AND (attendance_campus.id IS NULL OR attendance_campus.id=${campusId}::uuid)` : sql``}
        AND session.attendance_mode<>'none' AND session.state='open'
        AND (${at}::timestamptz<=session.ends_at+make_interval(hours => ${eventStaffHours})
          OR counts.checkout_pending>0)
        AND (
          ${portal}='principal'
          OR
          (${portal}='teacher' AND ${at}::timestamptz<=session.ends_at+make_interval(hours => ${eventStaffHours}) AND (
            EXISTS(
              SELECT 1 FROM staff_role_bindings binding
              WHERE binding.school_id=event.school_id AND binding.context_kind='event' AND binding.scope_id=event.id
                AND binding.user_id=${userId}::uuid AND binding.role_active
                AND binding.source_kind='event_assignment' AND binding.status='active'
                AND binding.starts_on<=${eventDay} AND (binding.ends_on IS NULL OR binding.ends_on>=${eventDay})
                AND 'events.attendance'=ANY(binding.permissions)
            )
            OR (event.event_type='class_test' AND event.subject_id IS NOT NULL AND EXISTS(
              SELECT 1 FROM campus_event_class_sections target
              JOIN staff_role_bindings binding ON binding.school_id=target.school_id
                AND binding.context_kind='class' AND binding.scope_id=target.class_section_id
              WHERE target.school_id=event.school_id AND target.event_id=event.id
                AND binding.user_id=${userId}::uuid AND binding.status='active' AND binding.role_active
                AND 'events.manage'=ANY(binding.permissions)
                AND ${eventDay} BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
                AND (event.starts_at AT TIME ZONE school.timezone)::date
                  BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
                AND (binding.subject_id=event.subject_id OR (binding.subject_id IS NULL AND EXISTS(
                  SELECT 1 FROM timetable_slots slot
                  WHERE slot.class_section_id=target.class_section_id AND slot.subject_id=event.subject_id
                )))
            ))
          ))
        )
      ORDER BY session.ends_at,session.id
    `;
}

export function eventDutyCandidates(schoolId:string,userId:string,at:Date,portal:EventPortal) {
  return sql<EventDutyCandidate>`
        SELECT event.id,event.title,
          concat(replace(staff.role,'_',' '),' duty',CASE WHEN event.venue<>'' THEN ' · '||event.venue ELSE '' END)::text AS detail,
          'Assigned event duty'::text AS status_label,event.starts_at AS due_at,event.starts_at AS occurs_at,event.created_at,
          (event.starts_at<=${at}::timestamptz+interval '48 hours')::boolean AS urgent,NULL::text AS subject_label,event.ends_at AS ends_at
        FROM campus_event_staff staff
        JOIN campus_events event ON event.id=staff.event_id AND event.school_id=staff.school_id
        WHERE staff.school_id=${schoolId}::uuid AND staff.user_id=${userId}::uuid
          AND event.status='published' AND event.ends_at>=${at}::timestamptz
          AND (${portal}='principal' OR EXISTS(
            SELECT 1 FROM staff_role_bindings binding
            WHERE binding.school_id=event.school_id AND binding.context_kind='event' AND binding.scope_id=event.id
              AND binding.user_id=${userId}::uuid AND binding.source_kind='event_assignment'
              AND binding.status='active' AND binding.role_active AND 'events.view'=ANY(binding.permissions)
              AND binding.starts_on<=campus_permission_date(event.school_id,${at}::timestamptz) AND (binding.ends_on IS NULL OR binding.ends_on>=campus_permission_date(event.school_id,${at}::timestamptz))
          ))
        ORDER BY event.starts_at,event.id
      `;
}

/** JSON aggregation preserves timestamps as offset-bearing strings. Normalize
 * only these known instant fields before the existing Work formatter. */
export function hydrateEventAction<T extends EventActionFact>(row:T):T {
  return {...row,due_at:row.due_at===null?null:new Date(row.due_at),
    occurs_at:row.occurs_at===null?null:new Date(row.occurs_at),created_at:row.created_at===null?null:new Date(row.created_at)};
}

export function visibleEventSessions(candidates:readonly EventSessionCandidate[],portal:EventPortal,at:Date) {
  const time=at.getTime();
  return candidates.filter(row=>{
    const end=new Date(row.due_at!).getTime(), exit=new Date(row.exit_at).getTime(), entry=new Date(row.entry_at).getTime();
    return time>=entry&&(time<=exit||(portal==="principal"&&row.checkout_pending>0))
      &&(time>=end||row.incomplete>0)&&(portal==="teacher"||time>=end||row.principal_assigned);
  });
}

export function workspaceEventFacts(schoolId:string,userId:string,at:Date,teacher:boolean,principal:boolean,campusId?:string) {
  const portal=(role:EventPortal,enabled:boolean)=>enabled?sql`jsonb_build_object(
    'duties',(SELECT COALESCE(jsonb_agg(item ORDER BY due_at,id),'[]'::jsonb) FROM (${eventDutyCandidates(schoolId,userId,at,role)}) item),
    'sessions',(SELECT COALESCE(jsonb_agg(item ORDER BY due_at,id),'[]'::jsonb) FROM (${eventSessionCandidates(schoolId,userId,at,role,campusId)}) item))`
    :sql`jsonb_build_object('duties','[]'::jsonb,'sessions','[]'::jsonb)`;
  return sql<WorkspaceEventFacts>`jsonb_build_object('teacher',${portal("teacher",teacher)},'principal',${portal("principal",principal)})`;
}

export function nextEventTransition(facts:WorkspaceEventFacts,at:Date):string|null {
  const now=at.getTime(), times:number[]=[];
  for(const role of ["teacher","principal"] as const){
    for(const row of facts[role].duties){
      times.push(new Date(row.due_at!).getTime()-48*3_600_000,new Date(row.ends_at).getTime()+1);
    }
    for(const row of facts[role].sessions){
      const end=new Date(row.due_at!).getTime(), entry=new Date(row.entry_at).getTime();
      if(row.incomplete>0&&(role==="teacher"||row.principal_assigned))times.push(entry);
      times.push(end);
      if(role==="teacher"||row.checkout_pending===0)times.push(new Date(row.exit_at).getTime()+1);
    }
  }
  const next=times.filter(time=>time>now).sort((a,b)=>a-b)[0];
  return next===undefined?null:new Date(next).toISOString();
}
