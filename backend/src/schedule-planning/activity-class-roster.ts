import { sql } from "kysely";

/** Exact class teaching bindings take precedence over a duplicate attendance group selection. */
export function activityClassEnrollmentSources(schoolId: string, versionId: string) {
  return sql`
    WITH version AS (
      SELECT id,school_id,class_section_id,term_id FROM schedule_versions
      WHERE school_id=${schoolId}::uuid AND id=${versionId}::uuid
    ), selected_classes AS (
      SELECT selected.group_id AS class_id,NULL::uuid AS term_id
      FROM version JOIN schedule_plan_groups selected ON selected.school_id=version.school_id AND selected.version_id=version.id
      WHERE selected.group_kind='class' AND selected.group_id IS DISTINCT FROM version.class_section_id
      UNION ALL
      SELECT class_section_id,term_id FROM version WHERE class_section_id IS NOT NULL
    )
    SELECT learner.person_id,enrollment.id AS enrollment_id,enrollment.revision,
      enrollment.enrolled_on,enrollment.inactive_from,term.starts_on,term.ends_on
    FROM selected_classes selected
    JOIN class_sections section ON section.school_id=${schoolId}::uuid AND section.id=selected.class_id
    JOIN enrollments enrollment ON enrollment.class_section_id=section.id
    JOIN academic_terms term ON term.id=enrollment.term_id AND term.school_id=section.school_id AND term.period_kind='teaching'
      AND (term.id=selected.term_id OR selected.term_id IS NULL AND term.academic_year=section.academic_year
        AND term.calendar_id IS NOT DISTINCT FROM section.calendar_id)
    JOIN students learner ON learner.id=enrollment.student_id AND learner.school_id=section.school_id`;
}
