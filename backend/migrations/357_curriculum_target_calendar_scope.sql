-- Preserve historical targets. Validate any new or revised target against its exact teaching calendar.
CREATE OR REPLACE FUNCTION validate_curriculum_subject_target_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM class_sections section
    JOIN academic_terms period ON period.school_id=section.school_id
      AND period.academic_year=section.academic_year
      AND period.calendar_id IS NOT DISTINCT FROM section.calendar_id
      AND period.period_kind='teaching'
    JOIN subjects subject ON subject.school_id=section.school_id AND subject.id=NEW.subject_id
    WHERE section.school_id=NEW.school_id AND section.id=NEW.class_section_id AND period.id=NEW.term_id
  ) THEN
    RAISE EXCEPTION 'Curriculum targets require one institution and an exact teaching calendar and year'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
