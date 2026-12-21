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
export async function operationalDiscovery(db: Kysely<Database> | Transaction<Database>,
  user: AuthUser, authority: WorkspaceReadAuthority, at: Date) {
  const schoolId=authority.actor.school_id, personId=authority.actor.person_id;
  if (!user.is_active || user.active_school_id!==schoolId || user.id!==authority.actor.user_id)
    throw new Error("The operational discovery authority does not match the selected account.");
  const access=await workspaceReadSchoolAccess(db,user.id,schoolId);
  const manages=(permission:string)=> access.role==="admin" || access.sources.some(source=>source.permission===permission && source.scope_kind==="institution");
  const row=(await sql<{
    has_loans:boolean; has_repairs:boolean; work_only:boolean; has_stays:boolean; has_services:boolean; has_published_sessions:boolean;
  }>`SELECT ${resourceLoanPresence(schoolId,personId)} AS has_loans,
    ${facilityRepairPresence(schoolId,personId,at)} AS has_repairs,
    ${workOnlyMembership(schoolId,user.id)} AS work_only,
    ${accommodationStayPresence(schoolId,personId)} AS has_stays,
    ${diningServicePresence(schoolId)} AS has_services,
    ${diningSessionPresence(schoolId,personId)} AS has_published_sessions`.execute(db)).rows[0]!;
  const resourcesManager=!row.work_only && manages("resources.manage"), accommodationManager=!row.work_only && manages("accommodation.manage");
  return {
    resources: {can_manage:resourcesManager,can_issue:resourcesManager,borrower:!row.work_only && row.has_loans,has_loans:!row.work_only && row.has_loans},
    facilities: {can_manage:manages("facilities.manage"),can_report:!row.work_only,has_repairs:row.has_repairs},
    accommodation: {can_manage:accommodationManager,can_offer:accommodationManager,has_stays:!row.work_only && row.has_stays},
    dining: {can_manage:!row.work_only && manages("dining.manage"),has_services:!row.work_only && row.has_services,has_published_sessions:!row.work_only && row.has_published_sessions},
  };
}
