import { sql } from "kysely";
import { currentAccountEndpoints } from "../campus-model-core/human-agent-account-projections.js";
import type { NoticeWorkspaceSource } from "./notices.service.js";

export interface NoticeWorkspaceFacts {
  personal: NoticeWorkspaceSource[];
  follow_up: NoticeWorkspaceSource[];
  direct: boolean;
  person_id: string | null;
}

/** The source owner supplies the exact recipient and current management
 * predicates to the shared Core read. Private notice content is excluded. */
export function noticeWorkspaceFacts(schoolId: string, userId: string, at: string, localDate: string, timeZone: string,
  institutionCommunicationResponsibility: boolean) {
    const personal=sql<NoticeWorkspaceSource>`
      SELECT CASE WHEN recipient.responded_at IS NOT NULL THEN 'completed'
        WHEN notice.status='published' AND notice.response_mode<>'information' THEN 'response'
        ELSE 'information' END AS kind,
        notice.id AS notice_id,recipient.id AS recipient_id,recipient.recipient_role,
        recipient.student_id,recipient.person_id,NULLIF(concat_ws(' ',student_person.first_name,student_person.last_name),'') AS student_name,
        notice.title,notice.response_mode,notice.priority,notice.revision AS notice_revision,
        recipient.revision AS recipient_revision,notice.due_at,notice.published_at,notice.cancelled_at,recipient.responded_at,notice.status
      FROM school_notice_recipients recipient
      JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
      LEFT JOIN students student ON student.id=recipient.student_id AND student.school_id=recipient.school_id
      LEFT JOIN school_people student_person ON student_person.id=student.person_id AND student_person.school_id=student.school_id
      WHERE recipient.school_id=${schoolId}::uuid
        AND notice.status IN ('published','cancelled')
        AND EXISTS(SELECT 1 FROM users account WHERE account.id=${userId}::uuid AND account.is_active)
        AND EXISTS(SELECT 1 FROM school_memberships membership
          WHERE membership.school_id=recipient.school_id AND membership.user_id=${userId}::uuid AND membership.is_active
          AND (CASE WHEN recipient.recipient_role IN ('staff','admin') THEN membership.role IN ('staff','admin')
            WHEN recipient.recipient_role='person' THEN true ELSE membership.role=recipient.recipient_role END))
        AND ((recipient.recipient_role IN ('staff','admin') AND recipient.user_id=${userId}::uuid)
          OR (recipient.recipient_role='person' AND notice_person_recipient_is_current(recipient.id,${userId}::uuid))
          OR (recipient.recipient_role='student' AND recipient.user_id=${userId}::uuid AND student.user_id=${userId}::uuid)
          OR (recipient.recipient_role='guardian' AND EXISTS(SELECT 1 FROM parents parent
            JOIN guardian_relationships relationship ON relationship.guardian_id=parent.id AND relationship.school_id=recipient.school_id
              AND relationship.student_id=recipient.student_id
            WHERE parent.id=recipient.guardian_id AND parent.user_id=${userId}::uuid)))
        AND ((notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
             AND (notice.due_at IS NULL OR notice.due_at>=${at}::timestamptz))
          OR (notice.status='published' AND recipient.responded_at IS NOT NULL
             AND (recipient.responded_at AT TIME ZONE ${timeZone})::date=${localDate}::date)
          OR (recipient.last_seen_notice_revision<notice.revision
            AND ((notice.status='published' AND notice.response_mode='information' AND (notice.published_at AT TIME ZONE ${timeZone})::date=${localDate}::date)
              OR (notice.status='cancelled' AND recipient.responded_at IS NULL AND (notice.cancelled_at AT TIME ZONE ${timeZone})::date=${localDate}::date))))
    `;
    const followUp=sql<NoticeWorkspaceSource>`
      SELECT 'follow_up' AS kind,notice.id AS notice_id,NULL::uuid AS recipient_id,NULL::text AS recipient_role,
        NULL::uuid AS student_id,NULL::uuid AS person_id,NULL::text AS student_name,notice.title,notice.response_mode,notice.priority,
        notice.revision AS notice_revision,NULL::int AS recipient_revision,notice.due_at,notice.published_at,notice.cancelled_at,
        NULL::timestamptz AS responded_at,notice.status,
        count(*) FILTER(WHERE delivery.status='failed')::int AS delivery_failures,
        count(*) FILTER(WHERE notice.response_mode<>'information' AND notice.due_at<${at}::timestamptz AND recipient.responded_at IS NULL)::int AS overdue_responses
      FROM school_notices notice JOIN school_notice_recipients recipient ON recipient.notice_id=notice.id AND recipient.school_id=notice.school_id
      LEFT JOIN LATERAL(SELECT attempt.status FROM school_notice_delivery_attempts attempt
        WHERE attempt.recipient_id=recipient.id ORDER BY attempt.created_at DESC,attempt.id DESC LIMIT 1) delivery ON true
      WHERE notice.school_id=${schoolId}::uuid AND notice.status='published'
        AND (notice.created_by=${userId}::uuid OR ${institutionCommunicationResponsibility})
        AND notice_actor_is_current_manager(notice.school_id,notice.id,${userId}::uuid,'messages.send')
      GROUP BY notice.id
      HAVING count(*) FILTER(WHERE delivery.status='failed')>0 OR
        count(*) FILTER(WHERE notice.response_mode<>'information' AND notice.due_at<${at}::timestamptz AND recipient.responded_at IS NULL)>0
    `;
    const direct=sql<{ allowed: boolean }>`SELECT EXISTS(
      SELECT 1 FROM school_notice_recipients recipient JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
      JOIN school_memberships membership ON membership.school_id=recipient.school_id AND membership.user_id=recipient.user_id
        AND membership.is_active AND membership.role IN ('staff','admin')
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE recipient.school_id=${schoolId}::uuid AND recipient.user_id=${userId}::uuid
        AND recipient.recipient_role IN ('staff','admin') AND notice.status IN ('published','cancelled')) AS allowed`;
    const person=sql<{ person_id: string }>`
      SELECT DISTINCT endpoint.person_id FROM (${currentAccountEndpoints(sql`${schoolId}::uuid`, userId, at)}) endpoint
      WHERE EXISTS (
        SELECT 1 FROM learning_offering_enrollments registration
        JOIN learning_offerings offering ON offering.school_id=registration.school_id AND offering.id=registration.offering_id AND offering.state='active'
        WHERE registration.school_id=endpoint.school_id AND registration.person_id=endpoint.person_id
          AND registration.starts_on<=campus_permission_date(endpoint.school_id,${at}::timestamptz)
          AND (registration.ends_on IS NULL OR registration.ends_on>campus_permission_date(endpoint.school_id,${at}::timestamptz))
      ) OR EXISTS (
        SELECT 1 FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        WHERE recipient.school_id=endpoint.school_id AND recipient.person_id=endpoint.person_id AND recipient.user_id=endpoint.user_id
          AND recipient.recipient_role='person' AND notice.status IN ('published','cancelled')
      )
      LIMIT 1
    `;
    return sql<NoticeWorkspaceFacts>`
      SELECT (SELECT COALESCE(jsonb_agg(item ORDER BY due_at NULLS LAST,published_at,recipient_id),'[]'::jsonb) FROM (${personal}) item) AS personal,
        (SELECT COALESCE(jsonb_agg(item ORDER BY due_at NULLS LAST,notice_id),'[]'::jsonb) FROM (${followUp}) item) AS follow_up,
        (SELECT allowed FROM (${direct}) item) AS direct,(SELECT person_id FROM (${person}) item) AS person_id`;
}

export function noticeWorkspaceResult(projection: NoticeWorkspaceFacts, institutionCommunicationResponsibility: boolean) {
  return { items: [...projection.personal,...projection.follow_up],
    direct_updates: institutionCommunicationResponsibility || projection.direct || projection.follow_up.length>0,
    ...(projection.person_id ? { person_update_id: projection.person_id } : {}) };
}
