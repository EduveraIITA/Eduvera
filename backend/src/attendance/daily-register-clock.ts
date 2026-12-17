import { sql, type RawBuilder } from "kysely";
import { primaryClassCampus } from "../common/class-campus-view.js";

/** Use a retained academic occurrence when present, otherwise the class's
 * primary campus on the register date. Callers must already scope the class
 * and teaching period to the institution. */
export function dailyRegisterClock(
  schoolId: RawBuilder<unknown>, classId: RawBuilder<unknown>, termId: RawBuilder<unknown>,
  date: RawBuilder<unknown>, institutionZone: RawBuilder<unknown>,
) {
  return sql<{ timezone: string; starts_at: Date; ends_at: Date }>`
    SELECT zone.timezone,
      COALESCE(retained.starts_at,((${date})::date::timestamp AT TIME ZONE zone.timezone)) AS starts_at,
      COALESCE(retained.ends_at,(((${date})::date+1)::timestamp AT TIME ZONE zone.timezone)) AS ends_at
    FROM (VALUES (1)) anchor(id)
    LEFT JOIN LATERAL (
      SELECT occurrence.timezone,occurrence.starts_at,occurrence.ends_at
      FROM activity_attendance_source_contexts context
      JOIN activity_attendance_registers register ON register.school_id=context.school_id AND register.id=context.register_id
      JOIN schedule_activity_occurrences occurrence ON occurrence.school_id=register.school_id AND occurrence.id=register.occurrence_id
      WHERE context.school_id=(${schoolId})::uuid AND context.source_kind='daily_class'
        AND context.source_id=concat((${classId})::uuid,':',(${termId})::uuid,':',to_char((${date})::date, 'YYYY-MM-DD'))
    ) retained ON true
    LEFT JOIN LATERAL (${primaryClassCampus(schoolId, classId, { date })}) campus ON retained.timezone IS NULL
    CROSS JOIN LATERAL (SELECT COALESCE(retained.timezone,campus.timezone,${institutionZone}) AS timezone) zone`;
}
