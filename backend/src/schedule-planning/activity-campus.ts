import { sql } from 'kysely';
import type { ActivityOccurrence } from './activity.contracts.js';
import type { PlanningDb } from './activity-occurrence.engine.js';

/** Callers supply only occurrences the current viewer may already read. */
export async function resolveActivityCampuses(
  db: PlanningDb,
  schoolId: string,
  rows: readonly Pick<ActivityOccurrence, "id" | "space_id" | "context_kind" | "context_ref" | "local_date">[],
) {
  const spaceIds = [...new Set(rows.flatMap(row => row.space_id ? [row.space_id] : []))];
  const academic = rows.filter(row => !row.space_id && row.context_kind === 'academic_class' && row.context_ref);
  const classIds = [...new Set(academic.map(row => row.context_ref!))];
  const dates = academic.map(row => row.local_date).sort();
  const [spaces, placements] = await Promise.all([
    spaceIds.length ? db.selectFrom('campus_spaces').select(['id', 'campus_id'])
      .where('school_id', '=', schoolId).where(sql<boolean>`id=ANY(${spaceIds}::uuid[])`).execute() : [],
    classIds.length ? db.selectFrom('class_campus_placements')
      .select(['class_section_id', 'campus_id', 'effective_from', 'effective_until'])
      .where('school_id', '=', schoolId).where('is_primary', '=', true)
      .where(sql<boolean>`class_section_id=ANY(${classIds}::uuid[])`)
      .where('effective_from', '<=', dates.at(-1)!)
      .where(eb => eb.or([eb('effective_until', 'is', null), eb('effective_until', '>=', dates[0]!)]))
      .orderBy('effective_from', 'desc').execute() : [],
  ]);
  const rooms = new Map(spaces.map(space => [space.id, space.campus_id]));
  const homeByClass = new Map<string, typeof placements>();
  for (const placement of placements) {
    const dated = homeByClass.get(placement.class_section_id) ?? [];
    dated.push(placement);
    homeByClass.set(placement.class_section_id, dated);
  }
  return new Map(rows.flatMap(row => {
    const home = row.space_id ? rooms.get(row.space_id)
      : row.context_kind === 'academic_class' && row.context_ref
        ? homeByClass.get(row.context_ref)?.find(placement => placement.effective_from <= row.local_date
          && (!placement.effective_until || placement.effective_until >= row.local_date))?.campus_id
        : undefined;
    return home ? [[row.id, home] as const] : [];
  }));
}
