import { sql } from "kysely";

export interface RestrictedCareDiscoveryFacts {
  can_report:boolean; can_manage_team:boolean; has_assignments:boolean;
}
/** No case content or case identifiers leave the restricted owner. */
export function restrictedCareDiscoveryFacts(userId:string, schoolId:string, at:Date) {
  return sql<RestrictedCareDiscoveryFacts>`(
    WITH membership AS (
      SELECT member.role FROM school_memberships member JOIN users account ON account.id=member.user_id AND account.is_active
      WHERE member.school_id=${schoolId}::uuid AND member.user_id=${userId}::uuid AND member.is_active
        AND member.role IN('admin','staff') AND campus_model_account_person_is_active(${schoolId}::uuid,${userId}::uuid,NULL,${at}::timestamptz)
      ORDER BY (member.role='admin') DESC LIMIT 1
    )
    SELECT jsonb_build_object(
      'can_report', EXISTS(SELECT 1 FROM membership),
      'can_manage_team', EXISTS(SELECT 1 FROM membership WHERE role='admin'),
      'has_assignments', EXISTS(SELECT 1 FROM membership) AND EXISTS(SELECT 1 FROM restricted_care_case_assignments assignment
        WHERE assignment.school_id=${schoolId}::uuid AND assignment.user_id=${userId}::uuid AND assignment.revoked_at IS NULL))
  )`;
}
