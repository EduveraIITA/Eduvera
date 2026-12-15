import { sql, type Expression } from 'kysely';

/** Unknown and institution-wide work remains visible in a narrowed workspace. */
export function includeCampusLocation(
  campusId: string | undefined,
  school: Expression<unknown>,
  space: Expression<unknown>,
) {
  if (!campusId) return sql<boolean>`true`;
  return sql<boolean>`NOT EXISTS (
    SELECT 1 FROM campus_spaces place
    WHERE place.school_id=${school} AND place.id=${space} AND place.campus_id<>${campusId}::uuid
  )`;
}
