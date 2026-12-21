import { sql } from "kysely";

/** Known source transitions that are not necessarily represented in today's
 * visible Work/agenda (for example a notice only entering oversight when its
 * response deadline passes). Return one time, never source contents or IDs.
 * Exact current action authority remains with the source owner. */
export function workspaceHiddenTransition(input: {
  schoolId: string; userId: string; personId: string; at: Date;
  institutionCommunication: boolean; sis: boolean; admin: boolean;
  effectiveUntil: string | Date | null;
}) {
  const { schoolId, userId, personId, at } = input;
  return sql<Date | null>`(
    SELECT min(transition_at) FROM (
      SELECT notice.due_at+interval '1 millisecond' AS transition_at
      FROM school_notices notice WHERE notice.school_id=${schoolId}::uuid AND notice.status='published'
        AND notice.response_mode<>'information' AND notice.due_at>=${at}
        AND (notice.created_by=${userId}::uuid OR ${input.institutionCommunication})
        AND notice_actor_is_current_manager(notice.school_id,notice.id,${userId}::uuid,'messages.send')
        AND EXISTS(SELECT 1 FROM school_notice_recipients recipient WHERE recipient.school_id=notice.school_id
          AND recipient.notice_id=notice.id AND recipient.responded_at IS NULL)
      UNION ALL
      SELECT boundary::timestamptz FROM people_imports source
      CROSS JOIN LATERAL unnest(ARRAY[source.updated_at+interval '1 hour',source.expires_at-interval '6 hours',source.expires_at]) boundary
      WHERE ${input.sis} AND source.school_id=${schoolId}::uuid AND source.state='draft'
        AND (${input.admin} OR source.created_by=${userId}::uuid) AND source.expires_at>${at}
      UNION ALL
      SELECT visitor.expires_at FROM gate_visitors visitor
      WHERE visitor.school_id=${schoolId}::uuid AND visitor.state='pending'
        AND ${userId}::uuid IN(visitor.host_user_id,visitor.recorded_by)
      UNION ALL
      SELECT followup.due_at+interval '1 millisecond' FROM attendance_followups followup
      WHERE followup.school_id=${schoolId}::uuid AND followup.state<>'resolved'
        AND ((followup.owner_user_id=${userId}::uuid AND coordination_actor_authorized(followup.school_id,followup.student_id,${userId}::uuid,'staff'))
          OR (${input.admin} AND followup.state='in_review'))
      UNION ALL
      SELECT boundary::timestamptz FROM dining_sessions session
      CROSS JOIN LATERAL unnest(ARRAY[session.starts_at,session.ends_at]) boundary
      WHERE session.school_id=${schoolId}::uuid AND session.published_at IS NOT NULL AND session.state NOT IN('ended','cancelled')
        AND ${personId}::uuid IN(session.operator_person_id,session.coordinator_person_id)
      UNION ALL
      SELECT boundary::timestamptz FROM facilities_external_assignments assignment
      CROSS JOIN LATERAL unnest(ARRAY[assignment.starts_at,assignment.ends_at]) boundary
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.status='granted'
        AND facilities_person_can_read(assignment.school_id,assignment.repair_id,${personId}::uuid,${at}::timestamptz)
      UNION ALL SELECT ${input.effectiveUntil}::timestamptz
    ) candidates WHERE transition_at>${at}::timestamptz
  )`;
}
