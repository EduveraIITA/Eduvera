-- Campus teaching closures have a separate scope from institution-wide calendar
-- days. Consumers without a teaching campus continue to use institutional days.
CREATE TABLE public.campus_teaching_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  date date NOT NULL,
  label varchar(160) NOT NULL CHECK (char_length(btrim(label)) >= 3),
  reason varchar(500) NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  kind text NOT NULL CHECK (kind IN ('public_holiday','local_holiday','emergency_closure')),
  state text NOT NULL DEFAULT 'published' CHECK (state IN ('published','removed')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by uuid NOT NULL REFERENCES public.users(id),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (campus_id,school_id) REFERENCES public.institution_campuses(id,school_id)
);

CREATE UNIQUE INDEX campus_teaching_closures_published_date_idx
  ON public.campus_teaching_closures (school_id,date,campus_id) WHERE state='published';

REVOKE ALL ON public.campus_teaching_closures FROM PUBLIC;

-- Apply the scope before the effective teacher and coverage projections select
-- their occurrences. Keep the established institution-wide closure precedence.
CREATE OR REPLACE FUNCTION public.planned_school_schedule_v2(p_school uuid,p_date date)
RETURNS TABLE(
  id uuid,class_section_id uuid,term_id uuid,weekday smallint,period_number smallint,
  starts_at time,ends_at time,title text,slot_type varchar,room varchar,teacher_user_id uuid,
  teacher_designation text,subject_id uuid,materials text[],cancelled boolean,
  day_plan_id uuid,plan_version integer,notice text,coverage_status text,
  occurrence_key text,source_kind text,source_record_id uuid,source_revision integer,source_version integer
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  WITH chosen AS MATERIALIZED (
    SELECT DISTINCT ON(version.class_section_id,version.term_id)
      version.id,version.class_section_id,version.term_id,version.revision
    FROM public.schedule_versions version
    WHERE version.school_id=p_school AND version.state='published' AND version.class_section_id IS NOT NULL
      AND p_date>=version.starts_on AND(version.ends_on IS NULL OR p_date<=version.ends_on)
    ORDER BY version.class_section_id,version.term_id,version.baseline ASC,version.starts_on DESC
  ), planned AS MATERIALIZED (
    SELECT schedule.* FROM public.legacy_effective_school_schedule(p_school,p_date) schedule
    WHERE schedule.day_plan_id IS NOT NULL OR NOT EXISTS(
      SELECT 1 FROM chosen version WHERE version.class_section_id=schedule.class_section_id AND version.term_id=schedule.term_id)
    UNION ALL
    SELECT period.id,version.class_section_id,version.term_id,period.weekday,period.period_number,period.starts_at,period.ends_at,
      period.title::text,period.slot_type,period.room,period.teacher_user_id,'Teacher'::text,period.subject_id,'{}'::text[],false,NULL::uuid,NULL::integer,''::text,
      CASE WHEN period.teacher_user_id IS NULL AND period.slot_type='class' THEN 'unassigned' ELSE 'not_required' END
    FROM chosen version JOIN public.schedule_periods period ON period.version_id=version.id
    WHERE period.weekday=extract(isodow FROM p_date)
      AND NOT EXISTS(SELECT 1 FROM public.day_plans plan WHERE plan.class_section_id=version.class_section_id
        AND plan.date=p_date AND plan.published_version IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM public.school_calendar_days calendar WHERE calendar.school_id=p_school
        AND calendar.date=p_date AND NOT calendar.is_instructional)
  )
  SELECT planned.*,
    encode(digest(concat_ws(':',p_school::text,planned.class_section_id::text,p_date::text,planned.period_number::text),'sha256'),'hex') AS occurrence_key,
    CASE WHEN planned.day_plan_id IS NOT NULL THEN 'daily_plan' WHEN published.id IS NOT NULL THEN 'published_timetable' ELSE 'legacy_timetable' END AS source_kind,
    CASE WHEN planned.day_plan_id IS NOT NULL THEN planned.day_plan_id WHEN published.id IS NOT NULL THEN published.id ELSE planned.id END AS source_record_id,
    CASE WHEN planned.day_plan_id IS NOT NULL THEN publication.published_revision WHEN published.id IS NOT NULL THEN published.revision ELSE legacy_slot.revision END AS source_revision,
    CASE WHEN planned.day_plan_id IS NOT NULL THEN planned.plan_version ELSE NULL::integer END AS source_version
  FROM planned LEFT JOIN public.day_plans plan ON plan.school_id=p_school AND plan.id=planned.day_plan_id
  LEFT JOIN public.day_plan_versions publication ON publication.school_id=plan.school_id
    AND publication.plan_id=plan.id AND publication.version=planned.plan_version
  LEFT JOIN LATERAL (
    SELECT chosen.id,chosen.revision FROM chosen JOIN public.schedule_periods period ON period.version_id=chosen.id
    WHERE planned.day_plan_id IS NULL AND chosen.class_section_id=planned.class_section_id AND chosen.term_id=planned.term_id AND period.id=planned.id LIMIT 1
  ) published ON true
  LEFT JOIN public.timetable_slots legacy_slot ON planned.day_plan_id IS NULL AND published.id IS NULL AND legacy_slot.id=planned.id
  LEFT JOIN public.day_plan_periods daily ON planned.day_plan_id IS NOT NULL
    AND daily.school_id=p_school AND daily.plan_id=planned.day_plan_id AND daily.id=planned.id
  LEFT JOIN public.schedule_periods recurring ON published.id IS NOT NULL
    AND recurring.version_id=published.id AND recurring.id=planned.id
  LEFT JOIN LATERAL (
    SELECT COALESCE(daily.operating_clock,recurring.operating_clocks->to_char(p_date,'YYYY-MM-DD')) AS clock,
      COALESCE(daily.space_id,recurring.space_id,legacy_slot.space_id) AS space_id
  ) context ON true
  LEFT JOIN public.campus_spaces space ON context.clock IS NULL AND space.school_id=p_school AND space.id=context.space_id
  LEFT JOIN LATERAL (
    SELECT placement.campus_id FROM public.class_campus_placements placement
    WHERE placement.school_id=p_school AND placement.class_section_id=planned.class_section_id
      AND placement.is_primary AND placement.effective_from<=p_date
      AND (placement.effective_until IS NULL OR placement.effective_until>=p_date)
    ORDER BY placement.effective_from DESC
    LIMIT 1
  ) home ON context.clock IS NULL AND space.campus_id IS NULL
  WHERE planned.slot_type<>'class' OR planned.cancelled OR NOT EXISTS (
    SELECT 1 FROM public.campus_teaching_closures closure
    WHERE closure.school_id=p_school AND closure.date=p_date AND closure.state='published'
      AND closure.campus_id=CASE WHEN context.clock IS NOT NULL THEN (context.clock->>'campus_id')::uuid
        ELSE COALESCE(space.campus_id,home.campus_id) END
  )
$$;
