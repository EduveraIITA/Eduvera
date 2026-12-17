-- One institution-local leave interval for timetable projection and conflict checks.
-- This pure helper reads no data. Endpoints are exclusive to preserve adjacency.
CREATE FUNCTION public.staff_leave_interval(p_start date,p_end date,p_portion text,p_timezone text)
RETURNS tstzrange
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT tstzrange(
    (p_start + CASE WHEN p_portion='second_half' THEN time '12:00' ELSE time '00:00' END) AT TIME ZONE p_timezone,
    (CASE WHEN p_portion='first_half' THEN p_end + time '12:00' ELSE (p_end+1)::timestamp END) AT TIME ZONE p_timezone,
    '[)'
  )
$$;

-- Preserve the existing projection's signature and execution privileges.
CREATE OR REPLACE FUNCTION public.effective_school_schedule(p_school uuid,p_date date)
RETURNS TABLE(
  id uuid,class_section_id uuid,term_id uuid,weekday smallint,period_number smallint,
  starts_at time,ends_at time,title text,slot_type varchar,room varchar,teacher_user_id uuid,
  teacher_designation text,subject_id uuid,materials text[],cancelled boolean,
  day_plan_id uuid,plan_version integer,notice text,coverage_status text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT planned.id,planned.class_section_id,planned.term_id,planned.weekday,planned.period_number,
    planned.starts_at,planned.ends_at,planned.title,planned.slot_type,planned.room,
    CASE WHEN active_replacement.user_id IS NOT NULL THEN active_replacement.user_id
      WHEN approved_leave.id IS NULL THEN planned.teacher_user_id ELSE NULL::uuid END AS teacher_user_id,
    CASE WHEN active_replacement.user_id IS NOT NULL THEN active_replacement.designation::text
      WHEN approved_leave.id IS NULL THEN planned.teacher_designation ELSE 'Cover needed'::text END AS teacher_designation,
    planned.subject_id,planned.materials,planned.cancelled,planned.day_plan_id,planned.plan_version,planned.notice,
    CASE WHEN active_replacement.user_id IS NOT NULL THEN 'accepted'::text
      WHEN approved_leave.id IS NULL THEN planned.coverage_status ELSE 'unassigned'::text END AS coverage_status
  FROM public.planned_school_schedule_v2(p_school,p_date) planned
  JOIN public.schools school ON school.id=p_school
  LEFT JOIN public.day_plan_periods daily ON planned.source_kind='daily_plan'
    AND daily.school_id=p_school AND daily.plan_id=planned.source_record_id AND daily.id=planned.id
  LEFT JOIN public.schedule_periods recurring ON planned.source_kind='published_timetable'
    AND recurring.version_id=planned.source_record_id AND recurring.id=planned.id
  CROSS JOIN LATERAL (
    SELECT COALESCE(daily.operating_clock,recurring.operating_clocks->to_char(p_date,'YYYY-MM-DD')) AS clock
  ) accepted
  CROSS JOIN LATERAL (
    SELECT COALESCE((accepted.clock->>'starts_at')::timestamptz,(p_date+planned.starts_at) AT TIME ZONE school.timezone) AS starts_at,
      COALESCE((accepted.clock->>'ends_at')::timestamptz,(p_date+planned.ends_at) AT TIME ZONE school.timezone) AS ends_at
  ) lesson
  LEFT JOIN LATERAL (
    SELECT request.id FROM public.staff_profiles absent JOIN public.staff_leave_requests request
      ON request.school_id=absent.school_id AND request.staff_profile_id=absent.id AND request.status='approved'
      AND request.starts_on<=(lesson.ends_at AT TIME ZONE school.timezone)::date
      AND request.ends_on>=(lesson.starts_at AT TIME ZONE school.timezone)::date
    CROSS JOIN LATERAL (
      SELECT public.staff_leave_interval(request.starts_on,request.ends_on,request.portion,school.timezone) AS interval
    ) absence
    WHERE absent.school_id=p_school AND absent.user_id=planned.teacher_user_id
      AND lower(absence.interval)<lesson.ends_at AND upper(absence.interval)>lesson.starts_at
    ORDER BY request.decided_at DESC NULLS LAST,request.id LIMIT 1
  ) approved_leave ON true
  LEFT JOIN public.staff_timetable_substitutions substitution
    ON substitution.school_id=p_school AND substitution.duty_date=p_date AND substitution.state='effective'
    AND substitution.source_occurrence_key=planned.occurrence_key AND substitution.source_schedule_id=planned.id
    AND substitution.source_kind=planned.source_kind AND substitution.source_record_id=planned.source_record_id
    AND substitution.source_revision=planned.source_revision AND substitution.source_version IS NOT DISTINCT FROM planned.source_version
    AND substitution.class_section_id=planned.class_section_id AND substitution.subject_id IS NOT DISTINCT FROM planned.subject_id
    AND substitution.period_number=planned.period_number AND substitution.starts_at=planned.starts_at AND substitution.ends_at=planned.ends_at
    AND substitution.original_teacher_user_id=planned.teacher_user_id
  LEFT JOIN LATERAL (
    SELECT profile.user_id,profile.designation FROM public.staff_profiles profile
    WHERE profile.id=substitution.replacement_staff_profile_id AND profile.school_id=substitution.school_id
      AND profile.user_id=substitution.replacement_teacher_user_id
      AND EXISTS(
        SELECT 1 FROM public.staff_coverage_tasks task
        JOIN public.staff_leave_requests request ON request.id=task.leave_request_id AND request.school_id=task.school_id
        WHERE task.id=substitution.coverage_task_id AND task.school_id=substitution.school_id
          AND task.status IN ('accepted','completed') AND request.status='approved'
      )
      AND(
        -- Completed-date accepted cover is historical staffing truth. Present
        -- eligibility never rewrites who was effective on an elapsed date.
        CASE WHEN accepted.clock IS NOT NULL THEN lesson.ends_at<=now()
          ELSE p_date<(now() AT TIME ZONE school.timezone)::date END
        OR(profile.status='active'
          AND EXISTS(SELECT 1 FROM public.users account WHERE account.id=profile.user_id AND account.is_active)
          AND EXISTS(SELECT 1 FROM public.school_memberships membership WHERE membership.school_id=profile.school_id
            AND membership.user_id=profile.user_id AND membership.role='staff' AND membership.is_active))
      ) LIMIT 1
  ) active_replacement ON true
$$;
