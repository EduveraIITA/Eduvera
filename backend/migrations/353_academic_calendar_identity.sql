-- A null calendar denotes the original institution calendar. Its stable public
-- identity is the institution ID. Existing rows, revisions and source links do
-- not need a rewrite. Named calendars are tenant-owned and use distinct IDs.
CREATE TABLE academic_calendars (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL CHECK (length(btrim(name)) > 0),
  PRIMARY KEY (school_id, id),
  CHECK (id <> school_id)
);

ALTER TABLE academic_terms
  ADD COLUMN calendar_id uuid,
  ADD COLUMN period_kind text NOT NULL DEFAULT 'teaching'
    CHECK (period_kind IN ('teaching', 'grading', 'intake')),
  ADD CONSTRAINT academic_terms_calendar_fk FOREIGN KEY (school_id, calendar_id)
    REFERENCES academic_calendars (school_id, id),
  ADD CONSTRAINT academic_terms_legacy_period_kind CHECK (calendar_id IS NOT NULL OR period_kind = 'teaching');

ALTER TABLE class_sections
  ADD COLUMN calendar_id uuid,
  ADD CONSTRAINT class_sections_calendar_fk FOREIGN KEY (school_id, calendar_id)
    REFERENCES academic_calendars (school_id, id);

-- Keep the legacy index names so reviewed duplicate responses retain their
-- existing command semantics. Scoped records use separate natural keys.
ALTER TABLE academic_terms DROP CONSTRAINT academic_terms_school_id_academic_year_name_key;
CREATE UNIQUE INDEX academic_terms_school_id_academic_year_name_key
  ON academic_terms (school_id, academic_year, name)
  WHERE calendar_id IS NULL;
CREATE UNIQUE INDEX academic_terms_scoped_period_name_key
  ON academic_terms (school_id, calendar_id, academic_year, period_kind, name)
  WHERE calendar_id IS NOT NULL;

ALTER TABLE class_sections DROP CONSTRAINT class_sections_school_id_academic_year_grade_section_key;
CREATE UNIQUE INDEX class_sections_school_id_academic_year_grade_section_key
  ON class_sections (school_id, academic_year, grade, section)
  WHERE calendar_id IS NULL;
CREATE UNIQUE INDEX class_sections_scoped_year_grade_section_key
  ON class_sections (school_id, calendar_id, academic_year, grade, section)
  WHERE calendar_id IS NOT NULL;

-- Return every compatible period if there is no exact configured choice.
CREATE FUNCTION academic_class_teaching_period_candidates(tenant uuid, class_id uuid, on_date date)
RETURNS TABLE (term_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public
AS $$
  WITH eligible AS (
    SELECT period.id, section.planning_term_id = period.id AS configured
    FROM class_sections section
    JOIN academic_terms period ON period.school_id = section.school_id
      AND period.calendar_id IS NOT DISTINCT FROM section.calendar_id
      AND period.academic_year = section.academic_year
      AND period.period_kind = 'teaching'
    WHERE section.id = class_id AND section.school_id = tenant
      AND on_date BETWEEN period.starts_on AND period.ends_on
  )
  SELECT id FROM eligible
  WHERE configured OR NOT EXISTS (SELECT 1 FROM eligible WHERE configured)
  ORDER BY id
$$;
