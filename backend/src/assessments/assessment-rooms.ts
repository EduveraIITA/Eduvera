import { sql, type Kysely } from 'kysely';
import { campusPlaceTrail } from '../common/campus-place-trail.js';
import type { Database } from '../database/types.js';

export const assessmentRoomLocation = sql<string>`concat_ws(' › ', campus.name,
  ${campusPlaceTrail(sql.ref('space.school_id'), sql.ref('space.campus_id'), sql.ref('space.id'))})`;

/** The caller checks authority before reading planning choices or an exact sitting's place. */
export function assessmentRooms(db: Kysely<Database>, schoolId: string) {
  return db.selectFrom('campus_spaces as space')
    .innerJoin('institution_campuses as campus', join => join.onRef('campus.id', '=', 'space.campus_id')
      .onRef('campus.school_id', '=', 'space.school_id'))
    .where('space.school_id', '=', schoolId)
    .select(['space.id', 'space.name', 'space.code', 'space.kind', 'space.capacity', 'space.exam_capacity',
      'space.av_notes', 'space.campus_id', 'campus.name as campus_name', 'campus.timezone as time_zone', assessmentRoomLocation.as('location_label')]);
}
