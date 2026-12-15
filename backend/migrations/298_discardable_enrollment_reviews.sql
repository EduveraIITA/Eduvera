ALTER TABLE people_intakes ADD COLUMN discarded_at timestamptz;
ALTER TABLE people_intakes ADD CONSTRAINT people_intakes_discarded_uncommitted
  CHECK (discarded_at IS NULL OR committed_student_id IS NULL);

ALTER TABLE student_enrollment_change_reviews ADD COLUMN discarded_at timestamptz;
ALTER TABLE student_enrollment_change_reviews ADD CONSTRAINT student_enrollment_change_reviews_discarded_uncommitted
  CHECK (discarded_at IS NULL OR committed_at IS NULL);
