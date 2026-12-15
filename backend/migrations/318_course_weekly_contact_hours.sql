ALTER TABLE learning_offering_academic_contexts
  ADD COLUMN lecture_hours_per_week numeric(5,2),
  ADD COLUMN tutorial_hours_per_week numeric(5,2),
  ADD COLUMN practical_hours_per_week numeric(5,2),
  ADD CONSTRAINT course_contact_hours_complete CHECK (
    num_nonnulls(lecture_hours_per_week,tutorial_hours_per_week,practical_hours_per_week) IN (0,3)),
  ADD CONSTRAINT course_contact_hours_weekly_bounds CHECK (
    lecture_hours_per_week>=0 AND tutorial_hours_per_week>=0 AND practical_hours_per_week>=0
    AND lecture_hours_per_week+tutorial_hours_per_week+practical_hours_per_week<=168);
