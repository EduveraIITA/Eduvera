import { workspaceAccommodationFacts,type WorkspaceAccommodationFact } from "./workspace-accommodation-read-model.js";
import { workspaceEventFacts,nextEventTransition,type WorkspaceEventFacts } from "../campus-events/workspace-event-projection.js";
import { nextAttendanceTransition, workspaceAttendanceFacts, type WorkspaceAttendanceFacts, type WorkspaceAttendanceClock } from "../attendance/workspace-attendance-projection.js";
import { workspaceRepairWorkFacts,workspaceRecentVerifiedRepairs,type WorkspaceRecentVerifiedRepair,type WorkspaceRepairWorkFacts } from "./workspace-repair-read-model.js";
import { workspaceResourceReturnFacts, type WorkspaceLoanFactRead } from "./workspace-resource-loan-read-model.js";
import { assessmentWorkspaceDiscovery, type AssessmentWorkspaceDiscovery } from "../assessments/assessment-workspace-discovery.js";
import { assignmentReadinessFacts, type AssignmentReadinessFacts } from "../learning/learning-assignment-readiness.js";
import { staffLeaveDiscoveryFacts, type StaffLeaveDiscoveryFacts } from "../staff-operations/staff-leave-work.projection.js";
import { financeWorkspaceDiscoveryFacts,financeWorkspaceDiscoveryResult,type FinanceDiscoveryFacts } from "../operations/finance-workspace-discovery.js";
import { visitSharingDiscovery,type VisitSharingDiscovery } from "../gate/visit-sharing-discovery.js";
import { restrictedCareWorkspaceFacts,type RestrictedCareWorkspaceFacts } from "../restricted-care/restricted-care-discovery.js";
import { scopedSchoolPermissionPredicate } from "../roles/authorization.js";
import { workspaceHiddenTransition } from "./workspace-temporal-projection.js";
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

/** Necessary source predicates for supplementary owner reads. A false value
 * proves the owner has no candidate; true still requires its authorization
 * and canonical source-state projection. */
export interface WorkspaceContributionPresence {
  visitAgenda: boolean;
  resourceReturns: boolean;
  accommodationAgenda: boolean;
  residentialOutings: boolean;
  departureMovement: boolean;
  careRecovery: boolean;
  staffLeaveAgenda: boolean;
  diningAgenda: boolean;
  assessmentActions: boolean;
  reportActions: boolean;
  assessmentAgenda: boolean;
  feedback: boolean;
}

export async function operationalDiscovery(db: Kysely<Database> | Transaction<Database>,
  user: AuthUser, authority: WorkspaceReadAuthority, at: Date, community:WorkspaceCommunityProjectionInput|null=null, campusId?:string, attendance:{date:string;teacher:boolean;principal:boolean;mode?:WorkspaceAttendanceClock["academic_mode"]}|null=null,events:{teacher:boolean;principal:boolean}|null=null) {
  const schoolId=authority.actor.school_id, personId=authority.actor.person_id;
  if (!user.is_active || user.active_school_id!==schoolId || user.id!==authority.actor.user_id)
    throw new Error("The operational discovery authority does not match the selected account.");
  const access=await workspaceReadSchoolAccess(db,user.id,schoolId);
  const limited=authority.membershipKeys.every(key=>key.endsWith(":assigned_work"));
  const manages=(permission:string)=> access.role==="admin" || access.sources.some(source=>source.permission===permission && source.scope_kind==="institution");
  const row=(await sql<{
    assessment:AssessmentWorkspaceDiscovery; assignments:AssignmentReadinessFacts; staff:StaffLeaveDiscoveryFacts; attendance_facts:WorkspaceAttendanceFacts|null; event_facts:WorkspaceEventFacts|null; contribution_sources:Omit<WorkspaceContributionPresence,"accommodationAgenda">; repair_facts:WorkspaceRepairWorkFacts; recent_repair_facts:WorkspaceRecentVerifiedRepair[]; resource_return_facts:WorkspaceLoanFactRead[]; accommodation_facts:WorkspaceAccommodationFact[]; has_loans:boolean; has_repairs:boolean; work_only:boolean; has_stays:boolean; has_services:boolean; has_published_sessions:boolean; fee_authority_possible:boolean; work_sources:Omit<WorkspaceWorkSourcePresence,"accommodation">; legacy_sources:Record<string,boolean>; finance:FinanceDiscoveryFacts; visits:VisitSharingDiscovery; care:RestrictedCareWorkspaceFacts; departure_manager:boolean; next_transition:Date|null; community:WorkspaceCommunityProjection|null;
  }>`SELECT
    ${attendance?sql`(SELECT to_jsonb(facts) FROM (${workspaceAttendanceFacts(schoolId,user.id,at,attendance.date,attendance.teacher,attendance.principal,campusId,attendance.mode)}) facts)`:sql`NULL::jsonb`} AS attendance_facts,
    ${events ? workspaceEventFacts(schoolId,user.id,at,events.teacher,events.principal,campusId) : sql`NULL::jsonb`} AS event_facts,
    (SELECT to_jsonb(facts) FROM (${workspaceRepairWorkFacts({schoolId,personId,manager:manages("facilities.manage"),campusId:campusId??null,at},authority.namespace)}) facts) AS repair_facts,
    (SELECT COALESCE(jsonb_agg(facts ORDER BY verified_at DESC,repair_id),'[]'::jsonb) FROM (${workspaceRecentVerifiedRepairs(schoolId,personId,campusId??null,at)}) facts) AS recent_repair_facts,
    CASE WHEN ${limited} THEN '[]'::jsonb ELSE (SELECT COALESCE(jsonb_agg(facts ORDER BY due_at,id),'[]'::jsonb) FROM (${workspaceResourceReturnFacts({schoolId,personId,manager:manages("resources.manage"),campusId},authority.namespace)}) facts) END AS resource_return_facts,
    CASE WHEN ${limited} THEN '[]'::jsonb ELSE (SELECT COALESCE(jsonb_agg(facts ORDER BY updated_at,id),'[]'::jsonb)
      FROM (${workspaceAccommodationFacts({schoolId,userId:user.id,personId,manager:manages("accommodation.manage"),campusId,timeZone:community?.timeZone??"UTC",at},authority.namespace)}) facts) END AS accommodation_facts,
    (SELECT to_jsonb(assessment) FROM (${assessmentWorkspaceDiscovery(schoolId,user.id,personId,access.role==="admin" || access.sources.some(source=>source.permission==="assessments.mark"),at)}) assessment) AS assessment,
    (SELECT to_jsonb(assignments) FROM (${assignmentReadinessFacts(schoolId,user.id,personId,at)}) assignments) AS assignments,
    (SELECT to_jsonb(staff) FROM (${staffLeaveDiscoveryFacts(schoolId,user.id,personId)}) staff) AS staff,
    ${financeWorkspaceDiscoveryFacts(user.id,schoolId,personId,at)} AS finance,
    ${visitSharingDiscovery(user.id,schoolId,personId,at)} AS visits,
    ${restrictedCareWorkspaceFacts(user.id,schoolId,at)} AS care,
    ${scopedSchoolPermissionPredicate(user.id,schoolId,"departure.manage","institution",sql`${schoolId}::uuid`,at)} AS departure_manager,
    ${workspaceHiddenTransition({schoolId,userId:user.id,personId,agentId:authority.actor.agent_id,namespace:authority.namespace,at,
    institutionCommunication:manages("messages.send"),sis:access.role==="admin"||access.sources.some(source=>source.permission==="sis.manage"),
    admin:access.role==="admin",effectiveUntil:authority.actor.effective_until})} AS next_transition,${workspaceCommunityProjection(db,schoolId,user.id,community,at)} AS community,${resourceLoanPresence(schoolId,personId)} AS has_loans,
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
      'visitAgenda', EXISTS(SELECT 1 FROM gate_visit_arrangements visit WHERE visit.school_id=${schoolId}::uuid AND visit.state='confirmed' AND visit.ends_at>${at}),
      'resourceReturns', EXISTS(SELECT 1 FROM resource_loans loan LEFT JOIN campus_model_workspace_resource_loan_facts fact
        ON fact.school_id=loan.school_id AND fact.environment_namespace_id=${authority.namespace} AND fact.loan_id=loan.id
        WHERE loan.school_id=${schoolId}::uuid AND ${personId}::uuid IN(loan.borrower_person_id,loan.custodian_person_id)
          AND (fact.source_revision IS DISTINCT FROM loan.revision OR fact.outstanding_count>0)),
      'residentialOutings', EXISTS(SELECT 1 FROM residential_outings outing WHERE outing.school_id=${schoolId}::uuid AND outing.state IN('submitted','approved','away')),
      'departureMovement', EXISTS(SELECT 1 FROM transport_trips trip WHERE trip.school_id=${schoolId}::uuid AND trip.state IN('planned','boarding','in_progress'))
        OR EXISTS(SELECT 1 FROM departure_plans plan WHERE plan.school_id=${schoolId}::uuid AND plan.is_current AND plan.state IN('planned','change_pending','ready','exception'))
        OR EXISTS(SELECT 1 FROM departure_change_requests request WHERE request.school_id=${schoolId}::uuid AND request.status='submitted')
        OR EXISTS(SELECT 1 FROM transport_duty_swap_requests swap WHERE swap.school_id=${schoolId}::uuid AND swap.status IN('submitted','accepted'))
        OR EXISTS(SELECT 1 FROM residential_outings outing WHERE outing.school_id=${schoolId}::uuid AND outing.state IN('submitted','approved','away')),
      'staffLeaveAgenda', EXISTS(SELECT 1 FROM staff_leave_requests request JOIN staff_profiles profile
        ON profile.id=request.staff_profile_id AND profile.school_id=request.school_id WHERE request.school_id=${schoolId}::uuid
        AND profile.user_id=${user.id}::uuid AND profile.person_id=${personId}::uuid AND profile.status='active' AND request.status='approved'),
      'diningAgenda', EXISTS(SELECT 1 FROM dining_sessions session WHERE session.school_id=${schoolId}::uuid AND session.published_at IS NOT NULL
        AND ${personId}::uuid IN(session.operator_person_id,session.coordinator_person_id))
        OR EXISTS(SELECT 1 FROM dining_weekly_plans plan WHERE plan.school_id=${schoolId}::uuid AND plan.published_at IS NOT NULL),
      'assessmentActions', EXISTS(SELECT 1 FROM assessments assessment WHERE assessment.school_id=${schoolId}::uuid AND assessment.status NOT IN('published','cancelled')),
      'reportActions', EXISTS(SELECT 1 FROM grading_report_batches batch WHERE batch.school_id=${schoolId}::uuid AND batch.status IN('draft','reviewed')),
      'assessmentAgenda', EXISTS(SELECT 1 FROM assessments assessment WHERE assessment.school_id=${schoolId}::uuid),
      'feedback', EXISTS(SELECT 1 FROM teacher_feedback_campaigns campaign WHERE campaign.school_id=${schoolId}::uuid AND campaign.closed_at IS NULL)
    ) AS contribution_sources,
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
       'facilities', EXISTS(SELECT 1 FROM facilities_repairs repair WHERE repair.school_id=${schoolId}::uuid AND repair.state<>'closed'
        AND (facilities_person_can_read(repair.school_id,repair.id,${personId}::uuid,${at}::timestamptz)
          OR ${manages("facilities.manage")} AND NOT facilities_repair_coordination_available(repair.school_id,repair.id))),
      'dining', EXISTS(SELECT 1 FROM dining_sessions session WHERE session.school_id=${schoolId}::uuid AND session.state NOT IN('ended','cancelled'))
        OR EXISTS(SELECT 1 FROM dining_issues issue WHERE issue.school_id=${schoolId}::uuid AND issue.state<>'resolved'),
      'visits', EXISTS(SELECT 1 FROM gate_visit_questions question WHERE question.school_id=${schoolId}::uuid AND question.state='waiting_for_review'),
      'gate', EXISTS(SELECT 1 FROM gate_visitors visitor WHERE visitor.school_id=${schoolId}::uuid AND visitor.state='pending'
        AND visitor.expires_at>${at} AND ${user.id}::uuid IN(visitor.host_user_id,visitor.recorded_by)),
      'staffLeave', EXISTS(SELECT 1 FROM staff_leave_requests request JOIN staff_profiles profile ON profile.school_id=request.school_id AND profile.id=request.staff_profile_id
        WHERE request.school_id=${schoolId}::uuid AND profile.user_id=${user.id}::uuid AND request.status='submitted')
    ) AS work_sources,
    jsonb_build_object(
      'staff_leave_review', EXISTS(SELECT 1 FROM staff_leave_requests request WHERE request.school_id=${schoolId}::uuid AND request.status='submitted'),
      'responsibility_offer', EXISTS(SELECT 1 FROM staff_responsibility_assignments assignment WHERE assignment.school_id=${schoolId}::uuid AND assignment.status='offered'),
      'coverage_offer', EXISTS(SELECT 1 FROM staff_coverage_tasks task WHERE task.school_id=${schoolId}::uuid AND task.status='offered'),
      'coverage_gap', EXISTS(SELECT 1 FROM staff_coverage_tasks task WHERE task.school_id=${schoolId}::uuid AND task.status IN('open','declined')),
      'transport_swap', EXISTS(SELECT 1 FROM transport_duty_swap_requests request WHERE request.school_id=${schoolId}::uuid AND request.target_user_id=${user.id}::uuid AND request.status='submitted'),
      'transport_swap_approval', EXISTS(SELECT 1 FROM transport_duty_swap_requests request WHERE request.school_id=${schoolId}::uuid AND request.status='accepted'),
      'assessment_invigilation', EXISTS(SELECT 1 FROM assessment_sitting_invigilators assignment WHERE assignment.school_id=${schoolId}::uuid AND assignment.user_id=${user.id}::uuid AND assignment.status='offered'),
      'event_duty', EXISTS(SELECT 1 FROM campus_event_staff staff WHERE staff.school_id=${schoolId}::uuid AND staff.user_id=${user.id}::uuid),
      'event_session_register', EXISTS(SELECT 1 FROM campus_event_sessions session WHERE session.school_id=${schoolId}::uuid AND session.state='open' AND session.attendance_mode<>'none'),
      'people_import_review', EXISTS(SELECT 1 FROM people_imports source WHERE source.school_id=${schoolId}::uuid AND source.state='draft'),
      'attendance_followup', EXISTS(SELECT 1 FROM attendance_followups source WHERE source.school_id=${schoolId}::uuid AND source.state<>'resolved'),
      'student_leave_review', EXISTS(SELECT 1 FROM leave_requests request JOIN students student ON student.id=request.student_id
        WHERE student.school_id=${schoolId}::uuid AND request.status='authorized'),
      'leave_signature', EXISTS(SELECT 1 FROM leave_requests request JOIN students student ON student.id=request.student_id
        WHERE student.school_id=${schoolId}::uuid AND request.status='pending_guardian'),
      'departure_change', EXISTS(SELECT 1 FROM departure_change_requests request WHERE request.school_id=${schoolId}::uuid AND request.status='submitted'),
      'policy_review', EXISTS(SELECT 1 FROM institution_policy_versions version WHERE version.school_id=${schoolId}::uuid AND version.status='in_review'),
      'policy_lifecycle', EXISTS(SELECT 1 FROM institution_policy_versions version WHERE version.school_id=${schoolId}::uuid AND
        (version.status='published' AND version.review_due_on IS NOT NULL OR version.status='draft' AND version.reviewed_at IS NOT NULL)),
      'attendance_reconciliation', EXISTS(SELECT 1 FROM attendance_reconciliation_cases review WHERE review.school_id=${schoolId}::uuid AND review.state='open'),
      'student_concern', EXISTS(SELECT 1 FROM chat_message_reports report JOIN chat_messages message ON message.id=report.message_id
        JOIN chat_conversations conversation ON conversation.id=message.conversation_id
        WHERE conversation.school_id=${schoolId}::uuid AND report.status IN('open','under_review')),
      'event_refund_reconciliation', EXISTS(SELECT 1 FROM campus_event_participants participant WHERE participant.school_id=${schoolId}::uuid AND participant.fee_invoice_id IS NOT NULL),
      'journey_reconciliation', EXISTS(SELECT 1 FROM transport_trips trip WHERE trip.school_id=${schoolId}::uuid AND trip.state NOT IN('completed','cancelled')),
      'day_plan_draft', EXISTS(SELECT 1 FROM day_plans plan WHERE plan.school_id=${schoolId}::uuid AND plan.draft_version IS NOT NULL),
      'schedule_draft', EXISTS(SELECT 1 FROM schedule_versions version WHERE version.school_id=${schoolId}::uuid AND version.state='draft' AND version.planning_origin='academic' AND NOT version.baseline),
      'responsibility_reassignment', EXISTS(SELECT 1 FROM staff_responsibility_assignments assignment WHERE assignment.school_id=${schoolId}::uuid AND assignment.status='declined'),
      'payment_capture_review', EXISTS(SELECT 1 FROM fee_gateway_orders gateway WHERE gateway.school_id=${schoolId}::uuid AND gateway.state='review_required'),
      'diary_acknowledgement', EXISTS(SELECT 1 FROM diary_items item WHERE item.school_id=${schoolId}::uuid AND item.requires_acknowledgement),
      'homework_completion', EXISTS(SELECT 1 FROM diary_items item WHERE item.school_id=${schoolId}::uuid AND item.item_type='homework'),
      'family_event', EXISTS(SELECT 1 FROM campus_event_participants participant WHERE participant.school_id=${schoolId}::uuid)
    ) AS legacy_sources`.execute(db)).rows[0]!;
  // If the operating rule changed after the initial snapshot, rerun only
  // the affected owner relation with the live mode selected by the database.
  if(attendance?.mode && row.attendance_facts && row.attendance_facts.clock.academic_mode!==attendance.mode) {
    row.attendance_facts=(await workspaceAttendanceFacts(schoolId,user.id,at,attendance.date,
      attendance.teacher,attendance.principal,campusId).execute(db)).rows[0]!;
  }
  const resourcesManager=!row.work_only && manages("resources.manage"), accommodationManager=!row.work_only && manages("accommodation.manage");
  return {
    attendanceFacts:row.attendance_facts ?? undefined,
    eventFacts:row.event_facts ?? undefined,
    repairFacts:row.repair_facts,
    recentRepairFacts:row.recent_repair_facts,
    resourceReturnFacts:row.resource_return_facts,
    accommodationFacts:row.accommodation_facts,
    contributionSources:{...row.contribution_sources,careRecovery:row.care.recoveryCount>0,accommodationAgenda:row.accommodation_facts.some(fact=>fact.agenda_eligible)},
    careRecoveryCount:row.care.recoveryCount,careOwnerWork:row.care.ownerWork,
    assessment:row.assessment,
    assignments:row.assignments,
    staff:row.staff,
    workSources:{...row.work_sources,recentRepairs:row.recent_repair_facts.length>0,accommodation:row.accommodation_facts.length>0},
    legacySources:{...row.legacy_sources,restricted_care_case:row.care.ownerWork.length>0},
    nextTransition: [row.next_transition ? new Date(row.next_transition).toISOString() : null,
      row.attendance_facts ? nextAttendanceTransition(row.attendance_facts,at,campusId) : null,
      row.event_facts ? nextEventTransition(row.event_facts,at) : null,
      ...row.recent_repair_facts.map(item=>new Date(new Date(item.verified_at).getTime()+7*86_400_000).toISOString())].filter((value):value is string=>Boolean(value)).sort()[0] ?? null,
    community:row.community,
    finance:financeWorkspaceDiscoveryResult(row.finance,personId,authority.actor.label),
    visits:row.visits,
    care:{can_report:row.care.can_report,can_manage_team:row.care.can_manage_team,has_assignments:row.care.has_assignments},
    departure:{can_manage:row.departure_manager},
    feeAuthorityPossible:row.fee_authority_possible,
    resources: {can_manage:resourcesManager,can_issue:resourcesManager,borrower:!row.work_only && row.has_loans,has_loans:!row.work_only && row.has_loans},
    facilities: {can_manage:manages("facilities.manage"),can_report:!row.work_only,has_repairs:row.has_repairs},
    accommodation: {can_manage:accommodationManager,can_offer:accommodationManager,has_stays:!row.work_only && row.has_stays},
    dining: {can_manage:!row.work_only && manages("dining.manage"),has_services:!row.work_only && row.has_services,has_published_sessions:!row.work_only && row.has_published_sessions},
  };
}
