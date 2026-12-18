-- Feedback routing, read and submission share the current class teaching date.
-- Institution-wide closing timestamps and results aggregation remain unchanged.
CREATE FUNCTION teacher_feedback_enrollment_current(
  tenant uuid, classroom uuid, teaching_term uuid, enrolled date, inactive date, at_time timestamptz
) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS (
    SELECT 1 FROM class_sections section
    JOIN schools school ON school.id=section.school_id
    JOIN academic_terms term ON term.school_id=section.school_id AND term.id=teaching_term
      AND term.calendar_id IS NOT DISTINCT FROM section.calendar_id AND term.academic_year=section.academic_year
      AND term.period_kind='teaching'
    LEFT JOIN LATERAL (
      SELECT campus.timezone FROM class_campus_placements placement
      JOIN institution_campuses campus ON campus.id=placement.campus_id AND campus.school_id=placement.school_id
      WHERE placement.school_id=tenant AND placement.class_section_id=classroom AND placement.is_primary
        AND placement.effective_from<=(at_time AT TIME ZONE campus.timezone)::date
        AND (placement.effective_until IS NULL OR placement.effective_until>=(at_time AT TIME ZONE campus.timezone)::date)
      ORDER BY placement.effective_from DESC LIMIT 1
    ) home ON true
    CROSS JOIN LATERAL (SELECT (at_time AT TIME ZONE COALESCE(home.timezone,school.timezone))::date AS today) clock
    WHERE section.school_id=tenant AND section.id=classroom
      AND clock.today BETWEEN GREATEST(enrolled,term.starts_on) AND term.ends_on
      AND (inactive IS NULL OR inactive>clock.today)
  )
$$;
REVOKE ALL ON FUNCTION teacher_feedback_enrollment_current(uuid,uuid,uuid,date,date,timestamptz) FROM PUBLIC;
DO $$
DECLARE
  definition text;
  previous_predicate constant text := '(now() AT TIME ZONE school.timezone)::date
                  BETWEEN GREATEST(enrollment.enrolled_on,term.starts_on) AND term.ends_on';
  predicate constant text := 'teacher_feedback_enrollment_current(campaign.school_id,campaign.class_section_id,enrollment.term_id,enrollment.enrolled_on,enrollment.inactive_from,now())';
  runtime_owner text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='teacher_feedback_campaigns'::regclass;
  EXECUTE format('ALTER FUNCTION teacher_feedback_enrollment_current(uuid,uuid,uuid,date,date,timestamptz) OWNER TO %I',runtime_owner);
  SELECT pg_get_functiondef('event_user_is_authorized_before_notice_scope(uuid,text,jsonb,uuid)'::regprocedure) INTO STRICT definition;
  IF (length(definition)-length(replace(definition,previous_predicate,'')))/length(previous_predicate)<>2 THEN
    RAISE EXCEPTION 'The existing feedback event calendar check has changed';
  END IF;
  EXECUTE replace(definition,previous_predicate,predicate);
END $$;
