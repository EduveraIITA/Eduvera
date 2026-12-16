import { sql } from "kysely";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";

/** One source for class-test options, discovery and dated write authority. */
export function classTestTeachingPairs(schoolId: string, staffId: string, at: string | Date = executionNow()) {
  return sql`SELECT DISTINCT section.id AS class_section_id, subject.id AS subject_id
    FROM staff_role_bindings binding
    JOIN schools school ON school.id=binding.school_id
    JOIN class_sections section ON section.school_id=binding.school_id AND section.id=binding.scope_id
    JOIN subjects subject ON subject.school_id=binding.school_id
      AND (subject.id=binding.subject_id OR binding.subject_id IS NULL AND EXISTS (
        SELECT 1 FROM timetable_slots slot WHERE slot.class_section_id=section.id AND slot.subject_id=subject.id
      ))
    WHERE binding.school_id=${schoolId}::uuid AND binding.user_id=${staffId}::uuid
      AND binding.context_kind='class' AND binding.source_kind='class_assignment'
      AND binding.status='active' AND binding.role_active
      AND binding.role_id IN (SELECT type.id FROM staff_responsibility_types type
        WHERE type.school_id=binding.school_id AND type.code IN ('class_teacher','subject_teacher'))
      AND (${at}::timestamptz AT TIME ZONE school.timezone)::date
        BETWEEN binding.starts_on AND COALESCE(binding.ends_on, 'infinity'::date)`;
}

export function assessmentReviewerAccounts(schoolId: string) {
  return sql`SELECT DISTINCT account.id,account.first_name,account.last_name
    FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE membership.school_id=${schoolId}::uuid AND membership.role='admin' AND membership.is_active`;
}
