import { sql } from "kysely";
import { assessmentReviewerAccounts, classTestTeachingPairs } from "./class-test-scope.js";

export interface AssessmentWorkspaceDiscovery {
  has_assigned: boolean;
  can_plan_class_test: boolean;
  can_plan_course: boolean;
}

export function assessmentWorkspaceDiscovery(schoolId: string, userId: string, personId: string | null, canMark: boolean, at: Date) {
  return sql<AssessmentWorkspaceDiscovery>`SELECT EXISTS (
        SELECT 1 FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid
          AND membership.is_active AND membership.role IN ('admin','staff') AND (
            EXISTS (SELECT 1 FROM assessment_staff_assignments assignment JOIN assessments assessment
              ON assessment.id=assignment.assessment_id AND assessment.school_id=assignment.school_id
              WHERE assignment.school_id=membership.school_id AND assignment.user_id=membership.user_id
                AND staff_has_resource_permission(membership.school_id,membership.user_id,'assessments.view','assessment',assessment.id))
            OR EXISTS (SELECT 1 FROM assessment_sitting_invigilators assignment JOIN assessment_sittings sitting ON sitting.id=assignment.sitting_id
              JOIN assessments assessment ON assessment.id=sitting.assessment_id AND assessment.school_id=sitting.school_id
              WHERE assignment.school_id=membership.school_id AND sitting.school_id=membership.school_id
                AND assignment.user_id=membership.user_id AND assignment.status IN ('offered','accepted'))
          )
      ) AS has_assigned,
      EXISTS (
        SELECT 1 FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid
          AND membership.is_active AND membership.role='staff'
          AND EXISTS (${classTestTeachingPairs(schoolId, userId, at)})
          AND EXISTS (${assessmentReviewerAccounts(schoolId)})
      ) AS can_plan_class_test,
    CASE WHEN ${canMark} AND ${personId}::uuid IS NOT NULL
      THEN (SELECT EXISTS (
        SELECT 1 FROM learning_offering_teaching_assignments appointment
        JOIN schools school ON school.id=appointment.school_id
        JOIN learning_offerings offering ON offering.school_id=appointment.school_id AND offering.id=appointment.offering_id AND offering.state='active'
        JOIN learning_offering_academic_contexts binding ON binding.school_id=offering.school_id AND binding.offering_id=offering.id
        WHERE appointment.school_id=${schoolId}::uuid AND appointment.person_id=${personId}::uuid AND appointment.can_publish
          AND appointment.starts_on<=(${at}::timestamptz AT TIME ZONE school.timezone)::date
          AND(appointment.ends_on IS NULL OR appointment.ends_on>(${at}::timestamptz AT TIME ZONE school.timezone)::date)
      ) AS allowed) ELSE false END AS can_plan_course`;
}
