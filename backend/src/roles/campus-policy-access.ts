import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import type { CampusPolicyAccess } from "../../../packages/contracts/src/wire/features/campusPolicyAccess.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { AuthUser } from "../common/request.js";
import type { Database } from "../database/types.js";

type Db = Kysely<Database> | Transaction<Database>;
export const CAMPUS_TERM_MANAGE = "schedule.campus.terms.manage";
export const CAMPUS_QR_MANAGE = "schedule.campus.qr.manage";
export const CAMPUS_INSIGHTS_VIEW = "insights.campus.view";
export const CAMPUS_EVENT_WINDOW_MANAGE = "events.campus.attendance_window.manage";
export const CAMPUS_DAILY_DEADLINE_MANAGE = "schedule.campus.daily_deadline.manage";
export const CAMPUS_EVENT_OBSERVATION_MANAGE = "events.campus.observation_window.manage";
const campusRulePermissions = [
  CAMPUS_TERM_MANAGE, CAMPUS_QR_MANAGE, CAMPUS_EVENT_WINDOW_MANAGE, CAMPUS_DAILY_DEADLINE_MANAGE, CAMPUS_EVENT_OBSERVATION_MANAGE,
] as const;
export const isCampusRulePermission = (capability: string) =>
  campusRulePermissions.some(permission => permission === capability);
type Permission = typeof campusRulePermissions[number] | typeof CAMPUS_INSIGHTS_VIEW;

async function membership(db: Db, user: AuthUser, school: string, writing: boolean) {
  const world = executionEnvironmentStorage.getStore();
  if (!user.is_active || user.active_school_id !== school || world?.institution_id && world.institution_id !== school) {
    throw new ForbiddenException("Choose this institution and its current world.");
  }
  const member = (await sql<{ role: string }>`SELECT membership.role FROM school_memberships membership
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE membership.school_id=${school}::uuid AND membership.user_id=${user.id}::uuid
      AND membership.is_active AND membership.role IN ('admin','staff')
    ORDER BY (membership.role='admin') DESC LIMIT 1
    ${writing ? sql`FOR SHARE OF membership,account` : sql``}`.execute(db)).rows[0];
  if (!member) throw new ForbiddenException("An active staff or administrator membership is required.");
  return member.role;
}

async function assignments(db: Db, actor: string, school: string, target?: { campus: string; permission: Permission; lock: boolean }) {
  return (await sql<{ id: string; name: string; permissions: string[] }>`
    SELECT campus.id,campus.name,role.capability_permissions AS permissions
    FROM staff_responsibility_assignments assignment
    JOIN staff_profiles staff ON staff.id=assignment.staff_profile_id AND staff.school_id=assignment.school_id
      AND staff.user_id=${actor}::uuid AND staff.status='active'
    JOIN staff_responsibility_types role ON role.id=assignment.responsibility_type_id AND role.school_id=assignment.school_id
      AND role.context_kind='campus' AND role.is_active
      AND role.capability_permissions <@ staff_role_allowed_permissions(role.context_kind)
    JOIN institution_campuses campus ON campus.id=assignment.campus_id AND campus.school_id=assignment.school_id
      AND campus.status='active'
    WHERE assignment.school_id=${school}::uuid AND assignment.status='active'
      AND campus_permission_date(${school}::uuid,${executionNow()}::timestamptz)
        BETWEEN assignment.starts_on AND COALESCE(assignment.ends_on,'infinity'::date)
      ${target ? sql`AND campus.id=${target.campus}::uuid AND ${target.permission}=ANY(role.capability_permissions)`
        : sql`AND role.capability_permissions && ARRAY[${sql.join(campusRulePermissions)}]::text[]`}
    ORDER BY campus.name,campus.id,assignment.id
    ${target?.lock ? sql`FOR SHARE OF assignment,staff,role,campus` : sql``}`.execute(db)).rows;
}

export async function authorizeCampusPolicy(db: Db, user: AuthUser, school: string, campus: string,
  permission: Permission, writing = false) {
  const role = await membership(db, user, school, writing);
  if (role === "admin") {
    const site = await db.selectFrom("institution_campuses").select("id")
      .where("school_id", "=", school).where("id", "=", campus).where("status", "=", "active")
      .$if(writing, query => query.forShare()).executeTakeFirst();
    if (!site) throw new NotFoundException("Active campus not found.");
  } else if (!(await assignments(db, user.id, school, { campus, permission, lock: writing })).length) {
    throw new ForbiddenException("This access requires a current appointment for the selected campus.");
  }
}

export async function readCampusPolicyAccess(db: Db, user: AuthUser, school: string): Promise<CampusPolicyAccess> {
  const role = await membership(db, user, school, false);
  const campuses = new Map<string, CampusPolicyAccess["campuses"][number]>();
  if (role === "admin") {
    const rows = await db.selectFrom("institution_campuses").select(["id", "name"])
      .where("school_id", "=", school).where("status", "=", "active").orderBy("name").orderBy("id").execute();
    for (const row of rows) campuses.set(row.id, { ...row, term_windows: true, qr_check_in: true, event_attendance_window: true, daily_register_deadline: true, event_observation_window: true });
  } else {
    for (const { id, name, permissions } of await assignments(db, user.id, school)) {
      const prior = campuses.get(id);
      campuses.set(id, { id, name, term_windows: !!prior?.term_windows || permissions.includes(CAMPUS_TERM_MANAGE),
        qr_check_in: !!prior?.qr_check_in || permissions.includes(CAMPUS_QR_MANAGE),
        event_attendance_window: !!prior?.event_attendance_window || permissions.includes(CAMPUS_EVENT_WINDOW_MANAGE),
        daily_register_deadline: !!prior?.daily_register_deadline || permissions.includes(CAMPUS_DAILY_DEADLINE_MANAGE),
        event_observation_window: !!prior?.event_observation_window || permissions.includes(CAMPUS_EVENT_OBSERVATION_MANAGE) });
    }
  }
  const terms = [...campuses.values()].some(campus => campus.term_windows)
    ? await db.selectFrom("academic_terms").select(["id", "name", "academic_year"]).where("school_id", "=", school)
      .orderBy("starts_on", "desc").orderBy("id").execute()
    : [];
  return { school_id: school, campuses: [...campuses.values()], terms };
}
