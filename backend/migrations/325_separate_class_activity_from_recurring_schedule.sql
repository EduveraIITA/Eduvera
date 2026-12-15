-- Class activities share the period tables but do not replace a recurring class timetable.
DROP INDEX public.schedule_one_draft;
CREATE UNIQUE INDEX schedule_one_draft ON public.schedule_versions(class_section_id,term_id)
  WHERE planning_origin='academic' AND state='draft' AND NOT baseline;

DROP INDEX public.schedule_distinct_start;
CREATE UNIQUE INDEX schedule_distinct_start ON public.schedule_versions(class_section_id,term_id,starts_on)
  WHERE planning_origin='academic' AND state='published' AND NOT baseline;

DO $$
DECLARE
  definition text;
  anchor constant text := 'version.state=''published'' AND version.class_section_id IS NOT NULL';
BEGIN
  SELECT pg_get_functiondef('public.planned_school_schedule_v2(uuid,date)'::regprocedure) INTO definition;
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Recurring timetable source predicate is missing';
  END IF;
  EXECUTE replace(definition, anchor, anchor || ' AND version.planning_origin=''academic''');
END $$;
