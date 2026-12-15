ALTER TABLE academic_terms ADD CONSTRAINT academic_terms_id_school_key UNIQUE (id, school_id);

CREATE TABLE campus_term_window_revisions (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  term_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  term_revision integer NOT NULL CHECK (term_revision > 0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  starts_on date,
  ends_on date,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, term_id, campus_id, revision),
  UNIQUE (school_id, actor_id, request_id),
  FOREIGN KEY (campus_id, school_id) REFERENCES institution_campuses(id, school_id),
  FOREIGN KEY (term_id, school_id) REFERENCES academic_terms(id, school_id),
  CHECK ((starts_on IS NULL) = (ends_on IS NULL) AND starts_on <= ends_on)
);
