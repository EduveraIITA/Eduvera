import { sql } from "kysely";

export interface RestrictedCareDiscoveryFacts {
  can_report:boolean; can_manage_team:boolean; has_assignments:boolean;
}
export interface RestrictedCareOwnerWorkFact {id:string;revision:number;requires_immediate_attention:boolean}
export interface RestrictedCareWorkspaceFacts extends RestrictedCareDiscoveryFacts {
  recoveryCount:number;
  ownerWork:RestrictedCareOwnerWorkFact[];
}

function careMembership(userId:string,schoolId:string,at:Date) {
  return sql`SELECT member.role FROM school_memberships member JOIN users account ON account.id=member.user_id AND account.is_active
      WHERE member.school_id=${schoolId}::uuid AND member.user_id=${userId}::uuid AND member.is_active
        AND member.role IN('admin','staff') AND campus_model_account_person_is_active(${schoolId}::uuid,${userId}::uuid,NULL,${at}::timestamptz)
      ORDER BY (member.role='admin') DESC LIMIT 1`;
}
function careDiscoveryFields(userId:string,schoolId:string) {
  return sql`'can_report', EXISTS(SELECT 1 FROM membership),
      'can_manage_team', EXISTS(SELECT 1 FROM membership WHERE role='admin'),
      'has_assignments', EXISTS(SELECT 1 FROM membership) AND EXISTS(SELECT 1 FROM restricted_care_case_assignments assignment
        WHERE assignment.school_id=${schoolId}::uuid AND assignment.user_id=${userId}::uuid AND assignment.revoked_at IS NULL)`;
}
/** No case content or case identifiers leave the restricted owner discovery. */
export function restrictedCareDiscoveryFacts(userId:string, schoolId:string, at:Date) {
  return sql<RestrictedCareDiscoveryFacts>`(WITH membership AS (${careMembership(userId,schoolId,at)})
    SELECT jsonb_build_object(${careDiscoveryFields(userId,schoolId)}))`;
}

/** Exact ownership criteria shared by administrator recovery and Work counts. */
export function orphanedCareOwner(schoolId:string,at:Date) {
  return sql`NOT EXISTS (
    SELECT 1 FROM restricted_care_case_assignments assignment
    JOIN school_memberships member ON member.school_id=assignment.school_id AND member.user_id=assignment.user_id
      AND member.is_active AND member.role IN ('admin','staff')
    JOIN users account ON account.id=member.user_id AND account.is_active
    WHERE assignment.school_id=care.school_id AND assignment.case_id=care.id AND assignment.user_id=care.owner_user_id
      AND assignment.assignment_role='owner' AND assignment.access_level='full' AND assignment.revoked_at IS NULL
      AND campus_model_account_person_is_active(${schoolId}::uuid,assignment.user_id,NULL,${at}::timestamptz)
  )`;
}
export function restrictedCareRecoveryCount(schoolId:string,at:Date) {
  return sql<{total:number}>`SELECT count(*)::int total FROM restricted_care_cases care
    WHERE care.school_id=${schoolId}::uuid AND care.status<>'closed' AND ${orphanedCareOwner(schoolId,at)}`;
}
export function restrictedCareOwnerWorkFacts(userId:string,schoolId:string) {
  return sql<RestrictedCareOwnerWorkFact>`SELECT care.id,care.revision,
    (care.urgency='urgent' OR care.safety_state='immediate_action_required') AS requires_immediate_attention
    FROM restricted_care_cases care JOIN restricted_care_case_assignments assignment
      ON assignment.school_id=care.school_id AND assignment.case_id=care.id AND assignment.user_id=care.owner_user_id
    WHERE care.school_id=${schoolId}::uuid AND care.owner_user_id=${userId}::uuid AND care.status<>'closed'
      AND assignment.assignment_role='owner' AND assignment.access_level='full' AND assignment.revoked_at IS NULL
    ORDER BY care.last_activity_at DESC,care.id`;
}

/** Only the current exact owner sees their opaque routing identifiers. Only
 * administrators see the orphan count. Neither branch selects case contents. */
export function restrictedCareWorkspaceFacts(userId:string,schoolId:string,at:Date) {
  return sql<RestrictedCareWorkspaceFacts>`(WITH membership AS MATERIALIZED (${careMembership(userId,schoolId,at)})
    SELECT jsonb_build_object(${careDiscoveryFields(userId,schoolId)},
      'recoveryCount',CASE WHEN EXISTS(SELECT 1 FROM membership WHERE role='admin') THEN
        (SELECT total FROM (${restrictedCareRecoveryCount(schoolId,at)}) facts) ELSE 0 END,
      'ownerWork',CASE WHEN EXISTS(SELECT 1 FROM membership) THEN
        (SELECT COALESCE(jsonb_agg(facts),'[]'::jsonb) FROM (${restrictedCareOwnerWorkFacts(userId,schoolId)}) facts) ELSE '[]'::jsonb END))`;
}
