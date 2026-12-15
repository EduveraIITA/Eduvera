ALTER TABLE class_sections ADD COLUMN planning_term_id uuid;

ALTER TABLE class_sections
  ADD CONSTRAINT class_sections_planning_term_fk
  FOREIGN KEY (planning_term_id, school_id) REFERENCES academic_terms (id, school_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX class_sections_planning_term_idx
  ON class_sections (planning_term_id, school_id) WHERE planning_term_id IS NOT NULL;
