ALTER TABLE assessment_cycles
  ADD COLUMN grading_period_id uuid,
  ADD COLUMN grading_window jsonb,
  ADD CONSTRAINT assessment_cycles_grading_period_fk FOREIGN KEY (school_id, grading_period_id)
    REFERENCES academic_terms (school_id, id),
  ADD CONSTRAINT assessment_cycles_grading_window_snapshot CHECK (
    (grading_period_id IS NULL AND grading_window IS NULL)
    OR (grading_period_id IS NOT NULL AND grading_window IS NOT NULL
      AND jsonb_typeof(grading_window) = 'object'
      AND grading_window ?& ARRAY['period_id','revision','name','starts_on','ends_on','time_zone']
      AND grading_window->>'period_id' IS NOT DISTINCT FROM grading_period_id::text)
  );
