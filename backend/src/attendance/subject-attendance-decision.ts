import { sql, type RawBuilder } from 'kysely';

/** Interpret the existing daily mark against the dated effective lesson.
 * Historical wall-clock schedules retain their institution clock. A modern
 * appointment uses its accepted end instant, and a daily checkout belongs
 * to the civil day of the class. No checkout means the original half-day
 * allocation by instructional position, not fabricated physical evidence. */
export function subjectAttendanceAttended(markAlias: string, lessonAlias: string,
  institutionZone: RawBuilder<unknown>, classZone: RawBuilder<unknown>) {
  const mark = (column: string) => sql.ref(`${markAlias}.${column}`);
  const lesson = (column: string) => sql.ref(`${lessonAlias}.${column}`);
  return sql<boolean>`${mark('status')} IN ('present','late') OR (${mark('status')}='half_day' AND (
    (${mark('check_out_at')} IS NOT NULL
      AND (${mark('check_out_at')} AT TIME ZONE CASE WHEN ${lesson('operating_timezone')} IS NULL
        THEN ${institutionZone} ELSE ${classZone} END)::date=${mark('date')}
      AND ${mark('check_out_at')}>=${lesson('effective_ends_at')})
    OR (${mark('check_out_at')} IS NULL AND ${lesson('instructional_index')}*2<=${lesson('instructional_count')}+1)))`;
}
