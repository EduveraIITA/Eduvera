import { sql, type RawBuilder } from 'kysely';
import type { PlanningDb } from '../schedule-planning/activity-occurrence.engine.js';
import type { ActivityParticipant } from '../schedule-planning/activity.contracts.js';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';

/** The Event owner reserves duty and attendance staff, never organizer access alone. */
export function eventDutyStaffRows(schoolId: string, eventId: string | RawBuilder<unknown>, startsAt: string | RawBuilder<unknown>) {
  return sql<{user_id:string;person_id:string|null;label:string;person_revision:number;source_revision:number}>`
    SELECT DISTINCT staff.user_id,person.id AS person_id,
      concat_ws(' ',person.first_name,person.last_name) AS label,person.revision AS person_revision,
      staff.access_revision AS source_revision
    FROM campus_event_staff staff
    LEFT JOIN LATERAL campus_model_current_account_endpoints(staff.school_id,staff.user_id,${startsAt}::timestamptz) endpoint ON true
    LEFT JOIN school_people person ON person.school_id=staff.school_id AND person.id=endpoint.person_id AND person.retired_at IS NULL
    WHERE staff.school_id=${schoolId}::uuid AND staff.event_id=${eventId}::uuid
      AND staff.role IN ('duty_staff','attendance_taker') ORDER BY staff.user_id,person_id`;
}

type EventAvailabilityRow = {
  event_id:string;session_id:string;revision:number;title:string;starts_at:Date;ends_at:Date;timezone:string;
  local_date:string;space_id:string|null;space_label:string|null;occurrence_id:string|null;
  person_id:string|null;user_id:string|null;label:string;person_revision:number;source_revision:number;
};

/** Prior Event publications may omit the duty projection or the entire schedule
 * occurrence. Read their live commitments for conflict checks only. The saved
 * source, roster and publication evidence remain untouched. */
export async function eventDutyAvailability(db:PlanningDb,schoolId:string,from:string,until:string,
  overlap?:{starts_at:string;ends_at:string}) {
  const rows=(await sql<EventAvailabilityRow>`
    SELECT event.id AS event_id,session.id AS session_id,session.revision,
      left(concat(event.title,' · ',session.title),160) AS title,
      session.starts_at,session.ends_at,clock.zone AS timezone,
      (session.starts_at AT TIME ZONE clock.zone)::date::text AS local_date,
      space.id AS space_id,space.name AS space_label,occurrence.id AS occurrence_id,staff.*
    FROM campus_events event JOIN campus_event_sessions session ON session.school_id=event.school_id AND session.event_id=event.id
    LEFT JOIN schedule_activity_occurrences occurrence ON occurrence.school_id=event.school_id AND occurrence.source='event'
      AND occurrence.source_ref=session.id::text AND occurrence.context_ref=event.id
    LEFT JOIN campus_spaces space ON space.school_id=event.school_id AND space.id=CASE WHEN session.use_event_space THEN event.space_id ELSE session.space_id END
    CROSS JOIN LATERAL (SELECT COALESCE(occurrence.timezone,session.operating_timezone,'UTC') AS zone) clock
    LEFT JOIN LATERAL (${eventDutyStaffRows(schoolId,sql`event.id`,sql`session.starts_at`)}) staff ON true
    WHERE event.school_id=${schoolId}::uuid AND event.status='published'
      AND (occurrence.id IS NULL OR occurrence.state='expected')
      AND session.ends_at>${executionNow().toISOString()}::timestamptz
      AND session.ends_at>(${from}::date::timestamp AT TIME ZONE clock.zone)
      AND session.starts_at<((${until}::date+1)::timestamp AT TIME ZONE clock.zone)
      ${overlap ? sql`AND session.ends_at>${overlap.starts_at}::timestamptz AND session.starts_at<${overlap.ends_at}::timestamptz` : sql``}
      AND (occurrence.id IS NULL OR (staff.person_id IS NOT NULL AND NOT EXISTS(
        SELECT 1 FROM schedule_activity_occurrence_people claim WHERE claim.school_id=event.school_id
          AND claim.occurrence_id=occurrence.id AND claim.requirement='required'
          AND (claim.person_id=staff.person_id OR claim.source_ref=concat('event_staff:',event.id,':',staff.user_id)))))
    ORDER BY session.id,staff.user_id,staff.person_id`.execute(db)).rows;
  return rows;
}

export function eventDutyParticipant(row:EventAvailabilityRow):ActivityParticipant|null {
  if(!row.person_id||!row.user_id)return null;
  return {person_id:row.person_id,label:row.label,person_revision:row.person_revision,participation_role:'lead',
    source_kind:'event',source_ref:`event_staff:${row.event_id}:${row.user_id}`,source_revision:row.source_revision,
    requirement:'required',attendance_expected:false};
}
