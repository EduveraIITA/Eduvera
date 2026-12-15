ALTER TABLE schedule_versions
  ADD COLUMN lab_batch_id uuid,
  ADD CONSTRAINT schedule_versions_lab_batch_course_ck
    CHECK (lab_batch_id IS NULL OR (offering_id IS NOT NULL AND planning_origin = 'activity' AND activity_purpose = 'teaching')),
  ADD CONSTRAINT schedule_versions_lab_batch_fk
    FOREIGN KEY (school_id, lab_batch_id) REFERENCES participation_groups (school_id, id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX schedule_versions_lab_batch_fk_idx
  ON schedule_versions (school_id, lab_batch_id) WHERE lab_batch_id IS NOT NULL;
