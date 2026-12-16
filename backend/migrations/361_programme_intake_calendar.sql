ALTER TABLE participation_groups
  ADD COLUMN intake_campus_id uuid,
  ADD COLUMN intake_period_id uuid,
  ADD COLUMN intake_period_revision integer,
  ADD CONSTRAINT participation_groups_intake_campus_fk FOREIGN KEY (intake_campus_id, school_id)
    REFERENCES institution_campuses (id, school_id),
  ADD CONSTRAINT participation_groups_intake_period_fk FOREIGN KEY (school_id, intake_period_id)
    REFERENCES academic_terms (school_id, id),
  ADD CONSTRAINT participation_groups_intake_period_review CHECK (
    (intake_period_id IS NULL) = (intake_period_revision IS NULL)
    AND (intake_period_revision IS NULL OR intake_period_revision > 0)
    AND (academic_programme_id IS NOT NULL OR (intake_campus_id IS NULL AND intake_period_id IS NULL)));
