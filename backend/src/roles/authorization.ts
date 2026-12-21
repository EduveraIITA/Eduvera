import { ForbiddenException } from "@nestjs/common";
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthUser, InstitutionMembershipRole } from "../common/request.js";
import type { Database } from "../database/types.js";
import { PERMISSIONS } from "./permissions.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";

type Db = Kysely<Database> | Transaction<Database>;

export interface AccessSource {
  permission: string;
  source_type: "administrator" | "assignment" | "responsibility" | "class_assignment" | "event_assignment" | "assessment_assignment" | "transport_trip" | "coverage" | "safeguarding_role" | "exception";
  source_id: string;
  source_name: string;
  scope_label: string;
  scope_kind?: "institution" | "assigned_resources";
  starts_on: string;
  ends_on: string | null;
}

async function activeMembership(db: Db, userId: string, schoolId: string, lock = false) {
  return (await sql<{ role: string }>`SELECT membership.role
    FROM school_memberships membership
    JOIN users account ON account.id=membership.user_id
    WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid
      AND membership.is_active AND account.is_active
    ORDER BY (membership.role='admin') DESC,(membership.role='staff') DESC,membership.role
    LIMIT 1 ${lock ? sql`FOR SHARE OF membership,account` : sql``}`.execute(db)).rows[0]?.role;
}

function administratorSources(schoolId: string, permission?: string): AccessSource[] {
  const requested = permission ? PERMISSIONS.filter(item => item.code === permission) : PERMISSIONS;
  return requested.map(item => ({
    permission: item.code, source_type: "administrator", source_id: schoolId, source_name: "Administrator authority",
    scope_label: "Institution", scope_kind: "institution", starts_on: "", ends_on: null,
  }));
}
function staffAccessSources(userId: string, schoolId: string, at: Date, permission?: string) {
  return sql<AccessSource>`WITH campus AS (
      SELECT (${at}::timestamptz AT TIME ZONE timezone)::date AS today FROM schools WHERE id=${schoolId}::uuid
    ), access_sources AS (
      SELECT capability.permission,binding.source_kind AS source_type,binding.source_id,
        binding.role_name AS source_name,binding.scope_label,
        CASE WHEN binding.context_kind='institution' AND binding.scope_id=${schoolId}::uuid THEN 'institution' ELSE 'assigned_resources' END AS scope_kind,
        binding.starts_on,binding.ends_on
      FROM staff_role_bindings binding CROSS JOIN campus
      CROSS JOIN LATERAL unnest(binding.permissions) AS capability(permission)
      WHERE binding.school_id=${schoolId}::uuid AND binding.user_id=${userId}::uuid
        AND (binding.status='active' OR (binding.status='completed' AND capability.permission IN ('events.view','departure.collect'))) AND binding.role_active
        AND binding.starts_on<=campus.today AND (binding.ends_on IS NULL OR binding.ends_on>=campus.today)

      UNION ALL
      SELECT capability.permission,'coverage',task.id,type.name,task.title,
        'assigned_resources',task.duty_date,task.duty_date
      FROM staff_coverage_tasks task
      JOIN staff_profiles profile ON profile.id=task.replacement_staff_profile_id AND profile.user_id=${userId}::uuid
      JOIN staff_responsibility_types type ON type.school_id=task.school_id AND type.code='subject_teacher'
      CROSS JOIN campus
      CROSS JOIN LATERAL unnest(CASE WHEN task.status='accepted' AND task.duty_date=campus.today
        THEN type.capability_permissions || ARRAY['dayplans.respond'] ELSE ARRAY['dayplans.respond'] END) AS capability(permission)
      WHERE task.school_id=${schoolId}::uuid AND task.status IN ('offered','accepted')
        AND task.duty_date>=campus.today

      UNION ALL
      SELECT capability.permission,'coverage',period.id,'Lesson cover',(CASE WHEN section.grade IS NOT NULL THEN academic_class_label(section.cohort_kind,section.grade,section.section) END),'assigned_resources',plan.date,plan.date
      FROM day_plans plan JOIN day_plan_periods period ON period.plan_id=plan.id AND period.version=plan.published_version
      JOIN class_sections section ON section.id=plan.class_section_id
      JOIN school_memberships member ON member.id=period.teacher_membership_id AND member.user_id=${userId}::uuid AND member.is_active
      CROSS JOIN campus
      CROSS JOIN LATERAL unnest(CASE WHEN period.coverage_status='accepted' AND plan.date=campus.today
        THEN ARRAY['dayplans.respond','timetable.view','attendance.view','attendance.record','photo.use']
        ELSE ARRAY['dayplans.respond','timetable.view'] END) AS capability(permission)
      WHERE plan.school_id=${schoolId}::uuid AND plan.date>=campus.today AND NOT period.cancelled AND period.coverage_status IN ('pending','accepted')

      UNION ALL
      SELECT capability.permission,'safeguarding_role',assignment.id,type.name,
        replace(assignment.role_kind,'_',' '),'institution',assignment.valid_from,assignment.valid_until
      FROM restricted_care_role_assignments assignment
      JOIN staff_responsibility_types type ON type.school_id=assignment.school_id AND type.code='safety_officer'
      CROSS JOIN campus
      CROSS JOIN LATERAL unnest(type.capability_permissions) AS capability(permission)
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.user_id=${userId}::uuid
        AND assignment.status='active' AND assignment.valid_from<=campus.today
        AND (assignment.valid_until IS NULL OR assignment.valid_until>=campus.today)

      UNION ALL
      SELECT exception.permission,'exception',exception.id,
        CASE exception.source_kind WHEN 'manual' THEN 'Approved access exception' ELSE 'Migration access exception' END,
        CASE exception.scope_kind WHEN 'assigned_resources' THEN 'Assigned resources only' ELSE 'Institution' END,
        exception.scope_kind,
        exception.valid_from,exception.valid_until
      FROM school_access_exceptions exception CROSS JOIN campus
      WHERE exception.school_id=${schoolId}::uuid AND exception.user_id=${userId}::uuid
        AND exception.status='active' AND campus.today BETWEEN exception.valid_from AND exception.valid_until
    )
    SELECT DISTINCT permission,source_type,source_id,source_name,scope_label,scope_kind,
      starts_on::text,ends_on::text
    FROM access_sources
    WHERE (${permission ?? null}::text IS NULL OR permission=${permission ?? null})
    ORDER BY permission,source_type,source_name,source_id`;
}

export interface WorkspaceMembershipAccess {
  role: string | null;
  memberships: Array<{ role: InstitutionMembershipRole; access_scope: "campus" | "assigned_work" }>;
  sources: AccessSource[];
}

/** Current membership and native source authority for a read-only Workspace.
 * The same staff permission query is used by the regular authorization path;
 * command-side locking and authorization retain their existing contract. */
export function workspaceMembershipAccess(userId: string, schoolId: string, at: Date) {
  return sql<WorkspaceMembershipAccess>`WITH members AS MATERIALIZED (
    SELECT membership.role,membership.access_scope FROM school_memberships membership
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid AND membership.is_active
  ), primary_membership AS (
    SELECT role FROM members ORDER BY (role='admin') DESC,(role='staff') DESC,role LIMIT 1
  )
  SELECT (SELECT role FROM primary_membership) AS role,
    COALESCE((SELECT jsonb_agg(members ORDER BY role) FROM members),'[]'::jsonb) AS memberships,
    CASE WHEN (SELECT role FROM primary_membership)='staff' THEN
      COALESCE((SELECT jsonb_agg(source ORDER BY permission,source_type,source_name,source_id)
        FROM (${staffAccessSources(userId,schoolId,at)}) source),'[]'::jsonb)
      ELSE '[]'::jsonb END AS sources`;
}

export function workspaceMembershipSources(schoolId: string, access: WorkspaceMembershipAccess): AccessSource[] {
  return access.role === "admin" ? administratorSources(schoolId) : access.sources;
}

export async function effectiveSchoolAccess(
  db: Db,
  userId: string,
  schoolId: string,
  permission?: string,
  lock = false,
): Promise<{ role: string; sources: AccessSource[] }> {
  z.uuid().parse(userId);
  z.uuid().parse(schoolId);
  if (permission && !PERMISSIONS.some((item) => item.code === permission)) {
    throw new ForbiddenException(`Unknown school permission ${permission}.`);
  }
  const role = await activeMembership(db, userId, schoolId, lock);
  if (!role) throw new ForbiddenException("An active membership in this institution is required.");
  if (role === "admin") {
    return { role, sources: administratorSources(schoolId, permission) };
  }
  if (role !== "staff") return { role, sources: [] };

  const sources = await staffAccessSources(userId, schoolId, executionNow(), permission).execute(db);
  return { role, sources: sources.rows };
}

/** Check the action on the SAME binding as the resource. Never combine the
 * permission from class A with a read-only relationship to class B. */
export function scopedSchoolPermissionPredicate(userId: string, schoolId: string, permission: string, context: string,
  resourceId: RawBuilder<unknown>, at: Date, subjectId?: string | null) {
  return sql<boolean>`EXISTS(
    SELECT 1 FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid AND membership.is_active
      AND (membership.role='admin' OR membership.role='staff' AND EXISTS(
        SELECT 1 FROM staff_role_bindings binding JOIN schools campus ON campus.id=binding.school_id
        WHERE binding.school_id=membership.school_id AND binding.user_id=membership.user_id
          AND binding.context_kind=${context} AND binding.scope_id=${resourceId}
          AND binding.status='active' AND binding.role_active
          AND binding.starts_on<=(${at}::timestamptz AT TIME ZONE campus.timezone)::date
          AND (binding.ends_on IS NULL OR binding.ends_on>=(${at}::timestamptz AT TIME ZONE campus.timezone)::date)
          AND ${permission}=ANY(binding.permissions)
          AND (${subjectId ?? null}::uuid IS NULL OR binding.subject_id IS NULL OR binding.subject_id=${subjectId ?? null}::uuid)
      ))
  )`;
}

export async function hasScopedSchoolPermission(
  db: Db, userId: string, schoolId: string, permission: string,
  context: string, resourceId: string, subjectId?: string | null,
) {
  const allowed = scopedSchoolPermissionPredicate(userId,schoolId,permission,context,sql`${resourceId}::uuid`,executionNow(),subjectId);
  return Boolean((await sql<{ allowed: boolean }>`SELECT ${allowed} AS allowed`.execute(db)).rows[0]?.allowed);
}

export async function schoolPermissionForUser(
  db: Db,
  userId: string,
  schoolId: string,
  permission: string,
  lock = false,
) {
  const access = await effectiveSchoolAccess(db, userId, schoolId, permission, lock);
  if (access.role !== "admin" && !access.sources.length) {
    throw new ForbiddenException(`School permission ${permission} is required.`);
  }
  return access;
}

export async function schoolPermission(db: Db, user: AuthUser, schoolId: string, permission: string, lock = false) {
  return schoolPermissionForUser(db, user.id, schoolId, permission, lock);
}

/** Campus-wide readers/writers must not promote a resource-only source to a
 * whole-institution permission. Discovery and exact-resource checks stay separate. */
export async function institutionSchoolPermissionForUser(db: Db, userId: string, schoolId: string, permission: string, lock = false) {
  const access = await effectiveSchoolAccess(db, userId, schoolId, permission, lock);
  const sources = access.sources.filter(source => source.scope_kind === "institution");
  if (access.role !== "admin" && !sources.length) throw new ForbiddenException(`Institution-scoped school permission ${permission} is required.`);
  return { ...access, sources };
}
export async function institutionSchoolPermission(db: Db, user: AuthUser, schoolId: string, permission: string, lock = false) {
  return institutionSchoolPermissionForUser(db, user.id, schoolId, permission, lock);
}

export async function assertActiveSchoolStaffMember(db: Db, userId: string, schoolId: string, workLabel: string) {
  const result = await sql<{ role: string; eligible: boolean }>`SELECT membership.role,true AS eligible
    FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid
      AND membership.role IN ('admin','staff') AND membership.is_active
    ORDER BY (membership.role='admin') DESC LIMIT 1`.execute(db);
  if (!result.rows[0]?.eligible) {
    throw new ForbiddenException(`Choose an active staff member before assigning ${workLabel.replaceAll("_", " ")}.`);
  }
  return result.rows[0];
}
