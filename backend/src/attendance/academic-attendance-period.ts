import { ConflictException, NotFoundException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import type { Database } from "../database/types.js";

/** The date-only attendance entry point preserves the exact register once opened.
 * Where there is no register, a scheduled lesson identifies the applicable
 * teaching period. We never choose between two equally applicable periods by name
 * or by their start dates. The exact ID is supplied only by owning server paths. */
export async function resolveAcademicAttendancePeriod(
  db: Kysely<Database>, schoolId: string, classId: string, date: string, exactTermId?: string,
) {
  const matches = await sql<{ term_id: string }>`
    WITH retained AS MATERIALIZED (
      SELECT register.term_id FROM attendance_registers register
      JOIN class_sections section ON section.school_id=register.school_id AND section.id=register.class_section_id
      JOIN academic_terms term ON term.school_id=register.school_id AND term.id=register.term_id
      WHERE register.school_id=${schoolId}::uuid AND register.class_section_id=${classId}::uuid
        AND register.date=${date}::date AND term.period_kind='teaching'
        AND (term.calendar_id IS NOT DISTINCT FROM section.calendar_id OR register.term_id=${exactTermId ?? null}::uuid)
    ), in_scope AS MATERIALIZED (
      SELECT term.id AS term_id FROM class_sections section JOIN academic_terms term
        ON term.school_id=section.school_id AND term.academic_year=section.academic_year
        AND term.calendar_id IS NOT DISTINCT FROM section.calendar_id AND term.period_kind='teaching'
      WHERE section.school_id=${schoolId}::uuid AND section.id=${classId}::uuid
        AND ${date}::date BETWEEN term.starts_on AND term.ends_on
    ), eligible AS MATERIALIZED (
      SELECT term_id FROM academic_class_teaching_period_candidates(${schoolId}::uuid,${classId}::uuid,${date}::date)
    ), scheduled AS MATERIALIZED (
      SELECT DISTINCT slot.term_id FROM effective_school_schedule_v4(${schoolId}::uuid,${date}::date) slot
      JOIN in_scope ON in_scope.term_id=slot.term_id
      WHERE slot.class_section_id=${classId}::uuid AND NOT slot.cancelled AND slot.slot_type IN ('class','activity')
    )
    SELECT term_id FROM retained WHERE ${exactTermId ?? null}::uuid IS NULL
    UNION ALL
    SELECT term_id FROM scheduled WHERE ${exactTermId ?? null}::uuid IS NULL AND NOT EXISTS(SELECT 1 FROM retained)
    UNION ALL
    SELECT term_id FROM eligible WHERE ${exactTermId ?? null}::uuid IS NULL
      AND NOT EXISTS(SELECT 1 FROM retained) AND NOT EXISTS(SELECT 1 FROM scheduled)
    UNION
    SELECT term_id FROM retained WHERE term_id=${exactTermId ?? null}::uuid
    UNION
    SELECT term_id FROM in_scope WHERE term_id=${exactTermId ?? null}::uuid
    LIMIT 2
  `.execute(db);
  if (matches.rows.length > 1) {
    throw new ConflictException("More than one teaching period applies to this register. Review the class’s planning term and existing registers.");
  }
  const match = matches.rows[0];
  if (!match) throw new NotFoundException("The class and date do not match an available teaching period.");
  return match.term_id;
}
