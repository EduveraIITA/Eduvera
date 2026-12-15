import { sql, type Expression, type Kysely } from 'kysely';
import type { Database } from '../database/types.js';

export async function campusClassIds(db: Kysely<Database>, schoolId: string, campusId: string | null, date: string) {
  if (!campusId) return null;
  const placements = await db.selectFrom('class_campus_placements').select('class_section_id')
    .where('school_id', '=', schoolId).where('campus_id', '=', campusId).where('is_primary', '=', true)
    .where('effective_from', '<=', date)
    .where(eb => eb.or([eb('effective_until', 'is', null), eb('effective_until', '>=', date)]))
    .execute();
  return placements.map(placement => placement.class_section_id);
}

export function reportClassScope(column: Expression<unknown>, classIds: string[] | null, classId: string | null = null) {
  const campus = classIds === null ? sql<boolean>`true` : sql<boolean>`${column}=ANY(${classIds}::uuid[])`;
  return classId ? sql<boolean>`${campus} AND ${column}=${classId}::uuid` : campus;
}
