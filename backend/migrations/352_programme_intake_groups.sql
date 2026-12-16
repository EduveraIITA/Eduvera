ALTER TABLE participation_groups
  ADD COLUMN academic_programme_id uuid,
  ADD COLUMN intake_label varchar(100),
  ADD COLUMN starting_stage varchar(100),
  ADD CONSTRAINT participation_groups_intake_details CHECK (
    (academic_programme_id IS NULL AND intake_label IS NULL AND starting_stage IS NULL)
    OR (academic_programme_id IS NOT NULL AND coalesce(length(btrim(intake_label)), 0) > 0
      AND (starting_stage IS NULL OR length(btrim(starting_stage)) > 0))
  ),
  ADD CONSTRAINT participation_groups_academic_programme_fk FOREIGN KEY (school_id, academic_programme_id)
    REFERENCES academic_programmes (school_id, id);

CREATE UNIQUE INDEX participation_groups_programme_intake_unique
  ON participation_groups (school_id, academic_programme_id, lower(intake_label))
  WHERE academic_programme_id IS NOT NULL AND is_active;
