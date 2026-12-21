import { sql } from "kysely";

/** Known source transitions that are not necessarily represented in today's
 * visible Work/agenda (for example a notice only entering oversight when its
 * response deadline passes). Return one time, never source contents or IDs.
 * Exact current action authority remains with the source owner. */
export function workspaceHiddenTransition(input: {
  schoolId: string; userId: string; personId: string; agentId: string; namespace: string; at: Date;
  institutionCommunication: boolean; sis: boolean; admin: boolean;
  effectiveUntil: string | Date | null;
}) {
  const { schoolId, userId, personId, agentId, namespace, at } = input;
  return sql<Date | null>`(
    SELECT min(transition_at) FROM (
      SELECT ((${at}::timestamptz AT TIME ZONE school.timezone)::date+1)::timestamp AT TIME ZONE school.timezone AS transition_at
      FROM schools school WHERE school.id=${schoolId}::uuid
      UNION ALL
      SELECT notice.due_at+interval '1 millisecond' AS transition_at
      FROM school_notices notice WHERE notice.school_id=${schoolId}::uuid AND notice.status='published'
        AND notice.response_mode<>'information' AND notice.due_at>=${at}
        AND (notice.created_by=${userId}::uuid OR ${input.institutionCommunication})
        AND notice_actor_is_current_manager(notice.school_id,notice.id,${userId}::uuid,'messages.send')
        AND EXISTS(SELECT 1 FROM school_notice_recipients recipient WHERE recipient.school_id=notice.school_id
          AND recipient.notice_id=notice.id AND recipient.responded_at IS NULL)
      UNION ALL
      SELECT boundary::timestamptz FROM people_imports source
      CROSS JOIN LATERAL unnest(ARRAY[source.updated_at+interval '1 hour',source.expires_at-interval '6 hours',source.expires_at]) boundary
      WHERE ${input.sis} AND source.school_id=${schoolId}::uuid AND source.state='draft'
        AND (${input.admin} OR source.created_by=${userId}::uuid) AND source.expires_at>${at}
      UNION ALL
      SELECT visitor.expires_at FROM gate_visitors visitor
      WHERE visitor.school_id=${schoolId}::uuid AND visitor.state='pending'
        AND ${userId}::uuid IN(visitor.host_user_id,visitor.recorded_by)
      UNION ALL
      SELECT followup.due_at+interval '1 millisecond' FROM attendance_followups followup
      WHERE followup.school_id=${schoolId}::uuid AND followup.state<>'resolved'
        AND ((followup.owner_user_id=${userId}::uuid AND coordination_actor_authorized(followup.school_id,followup.student_id,${userId}::uuid,'staff'))
          OR (${input.admin} AND followup.state='in_review'))
      UNION ALL
      SELECT boundary::timestamptz FROM dining_sessions session
      CROSS JOIN LATERAL unnest(ARRAY[session.starts_at,session.ends_at]) boundary
      WHERE session.school_id=${schoolId}::uuid AND session.published_at IS NOT NULL AND session.state NOT IN('ended','cancelled')
        AND ${personId}::uuid IN(session.operator_person_id,session.coordinator_person_id)
      UNION ALL
      SELECT boundary::timestamptz FROM facilities_external_assignments assignment
      CROSS JOIN LATERAL unnest(ARRAY[assignment.starts_at,assignment.ends_at]) boundary
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.status='granted'
        AND facilities_person_can_read(assignment.school_id,assignment.repair_id,${personId}::uuid,${at}::timestamptz)
      UNION ALL
      SELECT boundary FROM campus_model_agent_endpoints endpoint
      CROSS JOIN LATERAL unnest(ARRAY[endpoint.effective_from,endpoint.effective_until]) boundary
      WHERE endpoint.school_id=${schoolId}::uuid AND endpoint.endpoint_kind='account'
        AND endpoint.user_id=${userId}::uuid AND endpoint.status='active'
      UNION ALL
      SELECT boundary FROM campus_responsibility_team_memberships membership
      CROSS JOIN LATERAL unnest(ARRAY[membership.effective_from,membership.effective_until]) boundary
      WHERE membership.school_id=${schoolId}::uuid AND membership.environment_namespace_id=${namespace}
        AND membership.member_agent_id=${agentId}::uuid AND membership.status='active'
      UNION ALL
      SELECT boundary FROM campus_responsibility_assignments assignment
      CROSS JOIN LATERAL unnest(ARRAY[assignment.effective_from,assignment.effective_until]) boundary
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.environment_namespace_id=${namespace}
        AND assignment.status='active' AND (assignment.owner_agent_id=${agentId}::uuid OR EXISTS(
          SELECT 1 FROM campus_responsibility_team_memberships membership WHERE membership.school_id=assignment.school_id
            AND membership.environment_namespace_id=assignment.environment_namespace_id AND membership.team_agent_id=assignment.owner_agent_id
            AND membership.member_agent_id=${agentId}::uuid AND membership.status='active'
            AND (membership.effective_until IS NULL OR membership.effective_until>${at})
            AND (membership.effective_until IS NULL OR membership.effective_until>assignment.effective_from)
            AND (assignment.effective_until IS NULL OR assignment.effective_until>membership.effective_from)))
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM staff_role_bindings binding
      JOIN schools school ON school.id=binding.school_id
      CROSS JOIN LATERAL unnest(ARRAY[binding.starts_on,binding.ends_on+1]) boundary
      WHERE binding.school_id=${schoolId}::uuid AND binding.user_id=${userId}::uuid AND binding.role_active
        AND binding.status IN('active','completed')
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM school_access_exceptions exception
      JOIN schools school ON school.id=exception.school_id
      CROSS JOIN LATERAL unnest(ARRAY[exception.valid_from,exception.valid_until+1]) boundary
      WHERE exception.school_id=${schoolId}::uuid AND exception.user_id=${userId}::uuid AND exception.status='active'
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM restricted_care_role_assignments assignment
      JOIN schools school ON school.id=assignment.school_id
      CROSS JOIN LATERAL unnest(ARRAY[assignment.valid_from,assignment.valid_until+1]) boundary
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.user_id=${userId}::uuid AND assignment.status='active'
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM staff_coverage_tasks task
      JOIN staff_profiles profile ON profile.school_id=task.school_id AND profile.id=task.replacement_staff_profile_id
      JOIN schools school ON school.id=task.school_id
      CROSS JOIN LATERAL unnest(ARRAY[task.duty_date,task.duty_date+1]) boundary
      WHERE task.school_id=${schoolId}::uuid AND profile.user_id=${userId}::uuid AND profile.person_id=${personId}::uuid
        AND task.status IN('offered','accepted')
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM day_plans plan
      JOIN day_plan_periods period ON period.plan_id=plan.id AND period.version=plan.published_version
      JOIN school_memberships member ON member.id=period.teacher_membership_id AND member.user_id=${userId}::uuid AND member.is_active
      JOIN schools school ON school.id=plan.school_id
      CROSS JOIN LATERAL unnest(ARRAY[plan.date,plan.date+1]) boundary
      WHERE plan.school_id=${schoolId}::uuid AND NOT period.cancelled AND period.coverage_status IN('pending','accepted')
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM learning_offering_enrollments enrollment
      JOIN schools school ON school.id=enrollment.school_id
      JOIN learning_offerings offering ON offering.school_id=enrollment.school_id AND offering.id=enrollment.offering_id AND offering.state='active'
      CROSS JOIN LATERAL unnest(ARRAY[enrollment.starts_on,enrollment.ends_on]) boundary
      WHERE enrollment.school_id=${schoolId}::uuid AND enrollment.person_id=${personId}::uuid
      UNION ALL
      SELECT boundary::timestamp AT TIME ZONE school.timezone FROM learning_offering_teaching_assignments assignment
      JOIN schools school ON school.id=assignment.school_id
      JOIN learning_offerings offering ON offering.school_id=assignment.school_id AND offering.id=assignment.offering_id AND offering.state='active'
      CROSS JOIN LATERAL unnest(ARRAY[assignment.starts_on,assignment.ends_on]) boundary
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.person_id=${personId}::uuid
      UNION ALL
      SELECT boundary FROM accommodation_stays stay
      CROSS JOIN LATERAL unnest(ARRAY[stay.planned_starts_at,stay.planned_ends_at]) boundary
      WHERE stay.school_id=${schoolId}::uuid AND stay.state='accepted' AND stay.actual_move_out_at IS NULL
        AND ${personId}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)
      UNION ALL
      SELECT boundary FROM assessment_sittings sitting JOIN assessments assessment
        ON assessment.school_id=sitting.school_id AND assessment.id=sitting.assessment_id
      CROSS JOIN LATERAL unnest(ARRAY[
        sitting.starts_at-make_interval(mins=>(sitting.policy_snapshot->>'readiness_minutes_before')::int),
        sitting.ends_at+make_interval(mins=>(sitting.policy_snapshot->>'attendance_close_after_minutes')::int)+interval '1 millisecond'
      ]) boundary
      WHERE sitting.school_id=${schoolId}::uuid AND sitting.state='ready' AND assessment.status NOT IN('published','cancelled')
        AND (${input.admin} AND ${userId}::uuid IN(assessment.created_by,assessment.updated_by) OR EXISTS(
          SELECT 1 FROM assessment_sitting_invigilators invigilator WHERE invigilator.school_id=sitting.school_id
            AND invigilator.sitting_id=sitting.id AND invigilator.user_id=${userId}::uuid AND invigilator.status='accepted'))
      UNION ALL SELECT ${input.effectiveUntil}::timestamptz
    ) candidates WHERE isfinite(transition_at) AND transition_at>${at}::timestamptz
  )`;
}
