import { sql, type RawBuilder } from 'kysely';

/** Use the room of an already authorized effective period, falling back to its dated class placement. */
export function timetablePeriodCampus(school: string, date: RawBuilder<unknown>, alias: 'e' | 'ts') {
  const column = (name: string) => sql.ref(`${alias}.${name}`);
  return sql`
    LEFT JOIN day_plan_periods campus_daily ON campus_daily.id=${column('id')}
      AND campus_daily.plan_id=${column('day_plan_id')} AND campus_daily.version=${column('plan_version')}
    LEFT JOIN LATERAL (
      SELECT version.id FROM schedule_versions version
      WHERE ${column('day_plan_id')} IS NULL AND version.school_id=${school}::uuid
        AND version.class_section_id=${column('class_section_id')} AND version.term_id=${column('term_id')}
        AND version.state='published' AND version.planning_origin='academic' AND version.starts_on<=${date}
        AND (version.ends_on IS NULL OR version.ends_on>=${date})
      ORDER BY version.baseline ASC,version.starts_on DESC LIMIT 1
    ) campus_version ON true
    LEFT JOIN schedule_periods campus_recurring ON campus_recurring.version_id=campus_version.id AND campus_recurring.id=${column('id')}
    LEFT JOIN timetable_slots campus_legacy ON campus_legacy.id=${column('id')} AND ${column('day_plan_id')} IS NULL
      AND campus_version.id IS NULL AND campus_legacy.class_section_id=${column('class_section_id')} AND campus_legacy.term_id=${column('term_id')}
    LEFT JOIN campus_spaces period_room ON period_room.school_id=${school}::uuid AND period_room.id=CASE
      WHEN ${column('day_plan_id')} IS NOT NULL THEN campus_daily.space_id
      WHEN campus_version.id IS NOT NULL THEN campus_recurring.space_id ELSE campus_legacy.space_id END
    LEFT JOIN class_campus_placements period_placement ON period_room.id IS NULL AND period_placement.school_id=${school}::uuid
      AND period_placement.class_section_id=${column('class_section_id')} AND period_placement.is_primary
      AND period_placement.effective_from<=${date} AND (period_placement.effective_until IS NULL OR period_placement.effective_until>=${date})
    LEFT JOIN institution_campuses period_campus ON period_campus.school_id=${school}::uuid
      AND period_campus.id=COALESCE(period_room.campus_id,period_placement.campus_id) AND period_campus.status='active'`;
}

export function timetableCampusChoices(rows: readonly { campus_id?: string | null; campus_name?: string | null }[]) {
  return [...new Map(rows.flatMap(row => row.campus_id && row.campus_name ? [[row.campus_id, row.campus_name] as const] : [])).entries()]
    .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
