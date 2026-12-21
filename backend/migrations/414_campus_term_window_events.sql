-- Term windows are another accepted campus rule source. Extend the same
-- immutable receipt and current campus-scope delivery contract.
CREATE OR REPLACE FUNCTION campus_rule_event_source_valid(institution uuid,campus uuid,payload jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN payload->>'rule'='term_window' THEN EXISTS(
    SELECT 1 FROM campus_term_window_revisions receipt WHERE receipt.school_id=institution AND receipt.campus_id=campus
      AND payload->>'campus_id'=campus::text AND payload->>'term_id'=receipt.term_id::text
      AND payload->>'revision'=receipt.revision::text AND payload->>'request_id'=receipt.request_id::text
  ) ELSE EXISTS(
    SELECT 1 FROM (
      SELECT school_id,campus_id,revision,request_id,'qr' AS rule FROM campus_qr_attendance_rule_revisions
      UNION ALL SELECT school_id,campus_id,revision,request_id,'daily_deadline' FROM campus_daily_register_deadline_revisions
      UNION ALL SELECT school_id,campus_id,revision,request_id,'event_attendance' FROM campus_event_attendance_window_revisions
      UNION ALL SELECT school_id,campus_id,revision,request_id,'event_observation' FROM campus_event_observation_window_revisions
    ) receipt WHERE receipt.school_id=institution AND receipt.campus_id=campus
      AND payload->>'campus_id'=campus::text AND payload->>'rule'=receipt.rule
      AND payload->>'revision'=receipt.revision::text AND payload->>'request_id'=receipt.request_id::text
  ) END
$$;
CREATE OR REPLACE FUNCTION event_user_is_authorized_before_invitation_state(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN event_name='campus_rule.updated' THEN EXISTS(
    SELECT 1 FROM institution_campuses campus JOIN school_memberships member ON member.school_id=campus.school_id
      AND member.user_id=candidate_user_id AND member.is_active AND member.access_scope<>'assigned_work'
    JOIN users account ON account.id=member.user_id AND account.is_active
    WHERE campus.school_id=event_school_id AND campus.id::text=event_payload->>'campus_id' AND campus.status='active'
      AND campus_rule_event_source_valid(event_school_id,campus.id,event_payload)
      AND (member.role='admin'
        OR member.role='staff' AND EXISTS(
          SELECT 1 FROM staff_profiles staff
          JOIN staff_responsibility_assignments appointment ON appointment.school_id=staff.school_id AND appointment.staff_profile_id=staff.id
            AND appointment.campus_id=campus.id AND appointment.status='active'
          JOIN staff_responsibility_types role ON role.school_id=staff.school_id AND role.id=appointment.responsibility_type_id
            AND role.is_active AND role.context_kind='campus'
          WHERE staff.school_id=campus.school_id AND staff.user_id=candidate_user_id AND staff.status='active'
            AND campus_permission_date(campus.school_id,now()) BETWEEN appointment.starts_on AND COALESCE(appointment.ends_on,'infinity'::date)
            AND CASE event_payload->>'rule' WHEN 'qr' THEN 'schedule.campus.qr.manage' WHEN 'daily_deadline' THEN 'schedule.campus.daily_deadline.manage'
              WHEN 'event_attendance' THEN 'events.campus.attendance_window.manage' WHEN 'term_window' THEN 'schedule.campus.terms.manage' ELSE 'events.campus.observation_window.manage' END=ANY(role.capability_permissions)
        )
        OR event_payload->>'rule' IN ('event_attendance','event_observation') AND EXISTS(
          SELECT 1 FROM campus_event_sessions session JOIN campus_events event ON event.school_id=session.school_id AND event.id=session.event_id
          JOIN campus_spaces space ON space.school_id=event.school_id AND space.id=CASE WHEN session.use_event_space THEN event.space_id ELSE session.space_id END
          WHERE event.school_id=campus.school_id AND space.campus_id=campus.id AND event.status<>'cancelled'
            AND session.attendance_mode<>'none' AND session.state='open'
            AND event_user_is_authorized_before_campus_rules(event_school_id,'campus_event.updated',jsonb_build_object('event_id',event.id),candidate_user_id)
        )
        OR event_payload->>'rule' IN ('qr','daily_deadline','term_window') AND EXISTS(
          SELECT 1 FROM class_sections class WHERE class.school_id=campus.school_id
            AND (EXISTS(SELECT 1 FROM class_campus_placements placement WHERE placement.school_id=class.school_id
              AND placement.class_section_id=class.id AND placement.campus_id=campus.id AND placement.is_primary
              AND campus_permission_date(campus.school_id,now()) BETWEEN placement.effective_from AND COALESCE(placement.effective_until,'infinity'::date))
              OR event_payload->>'rule'='qr' AND EXISTS(SELECT 1 FROM timetable_slots slot JOIN campus_spaces room ON room.school_id=class.school_id AND room.id=slot.space_id
                WHERE slot.class_section_id=class.id AND room.campus_id=campus.id))
            AND (member.role='staff' AND (EXISTS(SELECT 1 FROM class_section_staff_assignments teacher WHERE teacher.school_id=class.school_id
                  AND teacher.class_section_id=class.id AND teacher.user_id=candidate_user_id AND teacher.ended_at IS NULL
                  AND campus_permission_date(campus.school_id,now()) BETWEEN teacher.valid_from AND COALESCE(teacher.valid_until,'infinity'::date))
                OR EXISTS(SELECT 1 FROM timetable_slots slot WHERE slot.class_section_id=class.id AND slot.teacher_user_id=candidate_user_id))
              OR EXISTS(SELECT 1 FROM enrollments enrollment JOIN students student ON student.school_id=class.school_id AND student.id=enrollment.student_id
                WHERE enrollment.class_section_id=class.id AND enrollment.is_active
                  AND (student.user_id=candidate_user_id OR EXISTS(SELECT 1 FROM guardian_relationships relationship JOIN parents parent ON parent.id=relationship.guardian_id
                    WHERE relationship.school_id=class.school_id AND relationship.student_id=student.id AND parent.user_id=candidate_user_id))))
        )
      )
  ) ELSE event_user_is_authorized_before_campus_rules(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
