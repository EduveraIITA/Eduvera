-- Keep a teaching appointment distinct from a membership that may act in the app.
ALTER TABLE day_plan_periods ADD COLUMN teacher_person_id uuid;
ALTER TABLE day_plan_periods ADD CONSTRAINT day_plan_teacher_person_scope
  FOREIGN KEY (school_id, teacher_person_id) REFERENCES school_people(school_id, id);
ALTER TABLE day_plan_periods ADD CONSTRAINT day_plan_one_teacher
  CHECK (teacher_person_id IS NULL OR (teacher_membership_id IS NULL AND slot_type = 'class'));
