import {workspaceCommunityProjection,type WorkspaceCommunityProjection,type WorkspaceCommunityProjectionInput} from "./workspace-community-projection.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "../database/types.js";
import type { AuthUser } from "../common/request.js";
import type { WorkspaceReadAuthority } from "./workspace-read-authority.js";
import { workspaceReadSchoolAccess } from "./workspace-read-authority.js";

/** These owner predicates share exact current resource/participant scopes.
 * The batch read and standalone owner discovery paths use the same fragments. */
export function resourceLoanPresence(schoolId: string, personId: string) {
  return sql<boolean>`EXISTS(SELECT 1 FROM resource_loans loan WHERE loan.school_id=${schoolId}::uuid AND loan.borrower_person_id=${personId}::uuid)`;
}
export function facilityRepairPresence(schoolId: string, personId: string, at: Date) {
  return sql<boolean>`EXISTS(SELECT 1 FROM facilities_repairs repair WHERE repair.school_id=${schoolId}::uuid
    AND facilities_person_can_read(repair.school_id,repair.id,${personId}::uuid,${at}::timestamptz))`;
}
export function accommodationStayPresence(schoolId: string, personId: string) {
  return sql<boolean>`EXISTS(SELECT 1 FROM accommodation_stays stay WHERE stay.school_id=${schoolId}::uuid
    AND ${personId}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id))`;
}
export function diningServicePresence(schoolId: string) {
  return sql<boolean>`EXISTS(SELECT 1 FROM dining_services service WHERE service.school_id=${schoolId}::uuid AND service.active)`;
}
export function diningSessionPresence(schoolId: string, personId: string) {
  return sql<boolean>`EXISTS(SELECT 1 FROM dining_sessions session WHERE session.school_id=${schoolId}::uuid AND session.published_at IS NOT NULL
    AND ${personId}::uuid IN(session.operator_person_id,session.coordinator_person_id))`;
}
export function workOnlyMembership(schoolId: string, userId: string) {
  return sql<boolean>`campus_membership_is_work_only(${schoolId}::uuid,${userId}::uuid)`;
}

/** Read the domain presence facts in one round trip, with the exact authority
 * captured for this Workspace and fenced again before its response is sent.
 * A presence bit never authorizes an action on an underlying source record. */
export interface WorkspaceWorkSourcePresence {
  activity: boolean;
  assignments: boolean;
  arrangements: boolean;
  nativeReviews: boolean;
  resources: boolean;
  facilities: boolean;
  accommodation: boolean;
  dining: boolean;
  visits: boolean;
  gate: boolean;
  recentRepairs: boolean;
  staffLeave: boolean;
}

export async function operationalDiscovery(db: Kysely<Database> | Transaction<Database>,
  user: AuthUser, authority: WorkspaceReadAuthority, at: Date, community:WorkspaceCommunityProjectionInput|null=null) {
  const schoolId=authority.actor.school_id, personId=authority.actor.person_id;
  if (!user.is_active || user.active_school_id!==schoolId || user.id!==authority.actor.user_id)
    throw new Error("The operational discovery authority does not match the selected account.");
  const access=await workspaceReadSchoolAccess(db,user.id,schoolId);
  const manages=(permission:string)=> access.role==="admin" || access.sources.some(source=>source.permission===permission && source.scope_kind==="institution");
  const row=(await sql<{
    has_loans:boolean; has_repairs:boolean; work_only:boolean; has_stays:boolean; has_services:boolean; has_published_sessions:boolean; fee_authority_possible:boolean; work_sources:WorkspaceWorkSourcePresence; community:WorkspaceCommunityProjection|null;
  }>`SELECT ${workspaceCommunityProjection(db,schoolId,user.id,community)} AS community,${resourceLoanPresence(schoolId,personId)} AS has_loans,
    ${facilityRepairPresence(schoolId,personId,at)} AS has_repairs,
    ${workOnlyMembership(schoolId,user.id)} AS work_only,
    ${accommodationStayPresence(schoolId,personId)} AS has_stays,
    ${diningServicePresence(schoolId)} AS has_services,
    ${diningSessionPresence(schoolId,personId)} AS has_published_sessions,
    EXISTS(SELECT 1 FROM institution_authority_mandates mandate
      JOIN institution_governance_offices office ON office.school_id=mandate.school_id AND office.id=mandate.holder_office_id AND office.status='active'
      JOIN institution_governance_appointments appointment ON appointment.school_id=office.school_id AND appointment.office_id=office.id AND appointment.status='active'
      WHERE mandate.school_id=${schoolId}::uuid AND mandate.status='active' AND mandate.holder_body_id IS NULL AND mandate.responsibility_type_id IS NULL
        AND 'decide'=ANY(mandate.powers) AND 'fee_instalment_decision'=ANY(mandate.matter_codes)
        AND appointment.linked_user_id=${user.id}::uuid AND appointment.person_id=${personId}::uuid) AS fee_authority_possible,
    jsonb_build_object(
      'activity', EXISTS(SELECT 1 FROM schedule_versions version WHERE version.school_id=${schoolId}::uuid AND version.planning_origin='activity' AND version.state IN('published','cancelled'))
        OR EXISTS(SELECT 1 FROM schedule_activity_occurrences occurrence WHERE occurrence.school_id=${schoolId}::uuid AND occurrence.source='activity'),
      'assignments', EXISTS(SELECT 1 FROM learning_assignments assignment
        JOIN learning_assignment_audience audience ON audience.school_id=assignment.school_id AND audience.assignment_id=assignment.id
        LEFT JOIN students student ON student.school_id=audience.school_id AND student.id=audience.student_id
        WHERE assignment.school_id=${schoolId}::uuid AND assignment.state='published'
          AND (audience.person_id=${personId}::uuid OR student.user_id=${user.id}::uuid OR assignment.reviewer_id=${user.id}::uuid)),
      'arrangements', EXISTS(SELECT 1 FROM fee_instalment_requests request
        WHERE request.school_id=${schoolId}::uuid AND ${user.id}::uuid IN(request.submitted_by,request.reviewer_user_id)
          AND NOT EXISTS(SELECT 1 FROM fee_instalment_decisions decision WHERE decision.school_id=request.school_id AND decision.request_id=request.id)
          AND NOT EXISTS(SELECT 1 FROM fee_instalment_withdrawals withdrawal WHERE withdrawal.school_id=request.school_id AND withdrawal.request_id=request.id)),
      'nativeReviews', EXISTS(SELECT 1 FROM fee_native_review_requests request
        WHERE request.school_id=${schoolId}::uuid AND request.route_kind='named' AND ${user.id}::uuid IN(request.submitted_by,request.reviewer_user_id)
          AND NOT EXISTS(SELECT 1 FROM fee_native_review_decisions decision WHERE decision.school_id=request.school_id AND decision.review_id=request.id)
          AND NOT EXISTS(SELECT 1 FROM fee_native_review_withdrawals withdrawal WHERE withdrawal.school_id=request.school_id AND withdrawal.review_id=request.id)),
      'resources', EXISTS(SELECT 1 FROM resource_loan_questions question
        JOIN resource_loans loan ON loan.school_id=question.school_id AND loan.id=question.loan_id
        WHERE question.school_id=${schoolId}::uuid AND question.state='open'
          AND ${personId}::uuid IN(loan.borrower_person_id,loan.custodian_person_id)),
      'facilities', EXISTS(SELECT 1 FROM facilities_repairs repair WHERE repair.school_id=${schoolId}::uuid AND repair.state<>'closed'),
      'accommodation', EXISTS(SELECT 1 FROM accommodation_stays stay WHERE stay.school_id=${schoolId}::uuid AND stay.state IN('offered','accepted')),
      'dining', EXISTS(SELECT 1 FROM dining_sessions session WHERE session.school_id=${schoolId}::uuid AND session.state NOT IN('ended','cancelled'))
        OR EXISTS(SELECT 1 FROM dining_issues issue WHERE issue.school_id=${schoolId}::uuid AND issue.state<>'resolved'),
      'visits', EXISTS(SELECT 1 FROM gate_visit_questions question WHERE question.school_id=${schoolId}::uuid AND question.state='waiting_for_review'),
      'gate', EXISTS(SELECT 1 FROM gate_visitors visitor WHERE visitor.school_id=${schoolId}::uuid AND visitor.state='pending'
        AND visitor.expires_at>${at} AND ${user.id}::uuid IN(visitor.host_user_id,visitor.recorded_by)),
      'recentRepairs', EXISTS(SELECT 1 FROM facilities_repair_receipts receipt WHERE receipt.school_id=${schoolId}::uuid AND receipt.action='verified'
        AND receipt.state='closed' AND receipt.recorded_at<=${at} AND receipt.recorded_at>${at}::timestamptz-interval '7 days'),
      'staffLeave', EXISTS(SELECT 1 FROM staff_leave_requests request JOIN staff_profiles profile ON profile.school_id=request.school_id AND profile.id=request.staff_profile_id
        WHERE request.school_id=${schoolId}::uuid AND profile.user_id=${user.id}::uuid AND request.status='submitted')
    ) AS work_sources`.execute(db)).rows[0]!;
  const resourcesManager=!row.work_only && manages("resources.manage"), accommodationManager=!row.work_only && manages("accommodation.manage");
  return {
    workSources:row.work_sources,
    community:row.community,
    feeAuthorityPossible:row.fee_authority_possible,
    resources: {can_manage:resourcesManager,can_issue:resourcesManager,borrower:!row.work_only && row.has_loans,has_loans:!row.work_only && row.has_loans},
    facilities: {can_manage:manages("facilities.manage"),can_report:!row.work_only,has_repairs:row.has_repairs},
    accommodation: {can_manage:accommodationManager,can_offer:accommodationManager,has_stays:!row.work_only && row.has_stays},
    dining: {can_manage:!row.work_only && manages("dining.manage"),has_services:!row.work_only && row.has_services,has_published_sessions:!row.work_only && row.has_published_sessions},
  };
}
