import { ForbiddenException } from '@nestjs/common';
import { sql } from 'kysely';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import type { ActivityOccurrence } from './activity.contracts.js';
import type { PlanningDb } from './activity-occurrence.engine.js';
import { resolveActivityCampuses } from './activity-campus.js';

type Grant = { kind: 'campus' | 'building' | 'department'; scope_id: string; campus_id: string | null; campus_name: string | null;
  department_people: string[]; starts_on: string; ends_on: string | null };
async function timetableGrants(db: PlanningDb, schoolId: string, actorId: string, personId: string) {
  return (await sql<Grant>`SELECT role.context_kind AS kind,COALESCE(assignment.campus_id,assignment.building_id,assignment.department_id) AS scope_id,
      campus.id AS campus_id,campus.name AS campus_name,assignment.starts_on::text,assignment.ends_on::text,
      ARRAY(SELECT DISTINCT staff.person_id FROM staff_profiles staff
        WHERE staff.school_id=assignment.school_id AND staff.id=ANY(assignment.department_staff_ids)
          AND staff.id=ANY(department_timetable_staff(assignment.school_id,assignment.department_id))
        ORDER BY staff.person_id) AS department_people
    FROM staff_responsibility_assignments assignment
    JOIN staff_profiles staff ON staff.id=assignment.staff_profile_id AND staff.school_id=assignment.school_id
      AND staff.status='active' AND staff.user_id=${actorId}::uuid AND staff.person_id=${personId}::uuid
    JOIN school_memberships member ON member.school_id=staff.school_id AND member.user_id=staff.user_id
      AND member.role IN ('staff','admin') AND member.is_active
    JOIN users account ON account.id=member.user_id AND account.is_active
    JOIN staff_responsibility_types role ON role.id=assignment.responsibility_type_id AND role.school_id=assignment.school_id
      AND role.is_active AND 'schedule.scope.view'=ANY(role.capability_permissions)
    LEFT JOIN campus_spaces building ON building.id=assignment.building_id AND building.school_id=assignment.school_id
      AND building.status='active' AND building.kind='building'
    LEFT JOIN institution_campuses campus ON campus.school_id=assignment.school_id AND campus.status='active'
      AND campus.id=COALESCE(assignment.campus_id,building.campus_id)
    LEFT JOIN organization_nodes department ON department.school_id=assignment.school_id AND department.kind='department'
      AND department.id=assignment.department_id
    WHERE assignment.school_id=${schoolId}::uuid AND assignment.status='active'
      AND ((role.context_kind='campus' AND campus.id=assignment.campus_id)
        OR (role.context_kind='building' AND building.id IS NOT NULL AND campus.id IS NOT NULL)
        OR (role.context_kind='department' AND department.id IS NOT NULL))
      AND campus_permission_date(assignment.school_id,${executionNow()}::timestamptz)
        BETWEEN assignment.starts_on AND COALESCE(assignment.ends_on,'infinity'::date)
    ORDER BY assignment.id`.execute(db)).rows;
}

async function buildingRooms(db: PlanningDb, schoolId: string, buildingIds: string[]) {
  if (!buildingIds.length) return [];
  return (await sql<{ building_id: string; room_id: string }>`WITH RECURSIVE locations AS (
    SELECT id AS building_id,id AS room_id,campus_id FROM campus_spaces
      WHERE school_id=${schoolId}::uuid AND id=ANY(${buildingIds}::uuid[]) AND status='active' AND kind='building'
    UNION
    SELECT parent.building_id,child.id,child.campus_id FROM locations parent
      JOIN campus_spaces child ON child.school_id=${schoolId}::uuid AND child.campus_id=parent.campus_id
        AND child.parent_space_id=parent.room_id AND child.status='active'
  ) SELECT building_id,room_id FROM locations`.execute(db)).rows;
}

export async function readScopedTimetable(db: PlanningDb, schoolId: string, actorId: string, personId: string,
  range: { from: string; until: string; page: number; campus_id?: string | undefined },
  project: () => Promise<ActivityOccurrence[]>, pageSize: number) {
  const discover = () => timetableGrants(db, schoolId, actorId, personId);
  const grants = await discover();
  if (!grants.some(grant => !range.campus_id || grant.campus_id === range.campus_id || grant.kind === 'department')) {
    throw new ForbiddenException('This timetable requires a current campus, building or department appointment.');
  }
  const teaching = (await project()).filter(row => row.source === 'academic' && row.purpose === 'teaching' && row.state === 'expected');
  const [campusByOccurrence, rooms, school] = await Promise.all([
    resolveActivityCampuses(db, schoolId, teaching),
    buildingRooms(db, schoolId, [...new Set(grants.filter(grant => grant.kind === 'building').map(grant => grant.scope_id))]),
    db.selectFrom('schools').select('timezone').where('id', '=', schoolId).executeTakeFirstOrThrow(),
  ]);
  const locations = new Set(rooms.map(room => `${room.building_id}:${room.room_id}`));
  const campuses = new Map(grants.flatMap(grant => grant.campus_id && grant.campus_name ? [[grant.campus_id, grant.campus_name] as const] : []));
  const inScope = teaching.filter(row => grants.some(grant => {
    if (grant.starts_on > row.local_date || grant.ends_on && grant.ends_on < row.local_date) return false;
    if (grant.kind === 'department') {
      return row.participants.some(person => person.participation_role === 'lead' && grant.department_people.includes(person.person_id));
    }
    return grant.campus_id === campusByOccurrence.get(row.id)
      && (grant.kind === 'campus' || row.space_id && locations.has(`${grant.scope_id}:${row.space_id}`));
  }));
  const authorizedCampuses = [...new Set(inScope.flatMap(row => campusByOccurrence.get(row.id) ?? []))];
  if (authorizedCampuses.some(id => !campuses.has(id))) {
    const sites = await db.selectFrom('institution_campuses').select(['id', 'name'])
      .where('school_id', '=', schoolId).where('status', '=', 'active').where('id', 'in', authorizedCampuses).execute();
    for (const site of sites) campuses.set(site.id, site.name);
  }
  if (JSON.stringify(await discover()) !== JSON.stringify(grants)) {
    throw new ForbiddenException('Your timetable appointment changed. Refresh this view.');
  }
  if (range.campus_id && !campuses.has(range.campus_id)) throw new ForbiddenException('This campus is outside your published timetable view.');
  const visible = range.campus_id ? inScope.filter(row => campusByOccurrence.get(row.id) === range.campus_id) : inScope;
  const items = visible.slice((range.page - 1) * pageSize, range.page * pageSize).map(row => ({
    id: row.id, title: row.title, purpose: row.purpose, starts_at: row.starts_at, ends_at: row.ends_at,
    local_date: row.local_date, timezone: row.timezone, space_label: row.space_label, campus_name: campuses.get(campusByOccurrence.get(row.id)!),
    state: row.state, participants: [], can_open_register: false,
  }));
  return { items, scope_view: true, campus_id: range.campus_id ?? null,
    campuses: [...campuses].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    from: range.from, until: range.until, timezone: school.timezone, page: range.page, page_size: pageSize,
    total: visible.length, total_pages: Math.ceil(visible.length / pageSize), can_manage: false };
}
