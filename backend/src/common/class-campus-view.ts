import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';

type Db = Kysely<Database> | Transaction<Database>;

/** Resolve current primary placements for specific classes within one institution. */
export async function classCampuses(db: Db, schoolId: string, date: string, classIds: readonly string[]) {
  if (!classIds.length) return new Map<string, string>();
  const placements = await db.selectFrom('class_campus_placements as placement')
    .innerJoin('institution_campuses as campus', join => join.onRef('campus.id', '=', 'placement.campus_id')
      .onRef('campus.school_id', '=', 'placement.school_id'))
    .select(['placement.class_section_id', 'placement.campus_id']).where('placement.school_id', '=', schoolId)
    .where('campus.status', '=', 'active').where('placement.is_primary', '=', true)
    .where(sql<boolean>`placement.class_section_id=ANY(${classIds}::uuid[])`)
    .where('placement.effective_from', '<=', date)
    .where(eb => eb.or([eb('placement.effective_until', 'is', null), eb('placement.effective_until', '>=', date)]))
    .execute();
  return new Map(placements.map(row => [row.class_section_id, row.campus_id]));
}

/** Attach dated primary locations to class choices the owning route already authorized. */
export async function classCampusView<T extends { id: string }>(
  db: Db, schoolId: string, date: string, classes: T[],
) {
  const [campuses, campusByClass] = await Promise.all([
    db.selectFrom('institution_campuses').select(['id', 'name']).where('school_id', '=', schoolId)
      .where('status', '=', 'active').orderBy('name').orderBy('id').execute(),
    classCampuses(db, schoolId, date, classes.map(row => row.id)),
  ]);
  return { campuses, class_campus_date: date, classes: classes.map(row => ({ ...row, campus_id: campusByClass.get(row.id) ?? null })) };
}
