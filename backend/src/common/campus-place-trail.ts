import { sql, type Expression, type Kysely, type Transaction } from 'kysely';

import type { Database } from '../database/types.js';

/** A location caption stays inside its original school and campus. */
export function campusPlaceTrail(school: Expression<unknown>, campus: Expression<unknown>, space: Expression<unknown>) {
  return sql<string | null>`(
    WITH RECURSIVE trail AS (
      SELECT place.id, place.parent_space_id, place.name, ARRAY[place.id] AS visited, 1 AS depth
      FROM campus_spaces place
      WHERE place.school_id = ${school} AND place.campus_id = ${campus} AND place.id = ${space}
      UNION ALL
      SELECT parent.id, parent.parent_space_id, parent.name, trail.visited || parent.id, trail.depth + 1
      FROM trail
      JOIN campus_spaces parent ON parent.id = trail.parent_space_id
      WHERE parent.school_id = ${school} AND parent.campus_id = ${campus}
        AND NOT parent.id = ANY(trail.visited) AND trail.depth < 32
    )
    SELECT string_agg(name, ' › ' ORDER BY depth DESC) FROM trail
  )`;
}

export function placeDisplayCode(code: string) {
  return /^PLACE_[0-9a-f]{32}$/i.test(code) ? code.slice(-8).toUpperCase() : code;
}

export function campusPlaceCaption(school: Expression<unknown>, campus: Expression<unknown>,
  space: Expression<unknown>, campusName: Expression<unknown>, code: Expression<unknown>) {
  return sql<string>`concat_ws(' › ',${campusName},${campusPlaceTrail(school, campus, space)}) || ' (' || CASE WHEN ${code} ~* '^PLACE_[0-9A-F]{32}$' THEN upper(right(${code},8)) ELSE ${code} END || ')'`;
}

/** The caller has already checked authority to plan for the institution. */
export async function planningPlaces(db: Kysely<Database> | Transaction<Database>, schoolId: string, use?: 'school_period') {
  const caption = campusPlaceCaption(sql`space.school_id`, sql`space.campus_id`, sql`space.id`, sql`campus.name`, sql`space.code`);
  const eligible = use === 'school_period' ? sql`AND space.kind<>'virtual'
    AND NOT EXISTS (SELECT 1 FROM accommodation_rooms room
      WHERE room.school_id=space.school_id AND room.space_id=space.id AND room.active)` : sql``;
  return (await sql<{ id: string; name: string; label: string; timezone: string; format_locale: string | null }>`SELECT space.id,space.name,campus.timezone,campus.format_locale,
    ${caption} AS label
    FROM campus_spaces space
    JOIN institution_campuses campus ON campus.school_id=space.school_id AND campus.id=space.campus_id
    WHERE space.school_id=${schoolId}::uuid AND space.status='active' AND campus.status='active' ${eligible}
    ORDER BY campus.name, label, space.id`.execute(db)).rows;
}
