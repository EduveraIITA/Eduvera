CREATE TABLE campus_event_observation_window_revisions (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  institution_revision integer NOT NULL CHECK (institution_revision >= 0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  observation_hours_before integer CHECK (observation_hours_before BETWEEN 0 AND 168),
  observation_hours_after integer CHECK (observation_hours_after BETWEEN 0 AND 168),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, campus_id, revision),
  UNIQUE (school_id, actor_id, request_id),
  FOREIGN KEY (campus_id, school_id) REFERENCES institution_campuses(id, school_id),
  CHECK ((observation_hours_before IS NULL) = (observation_hours_after IS NULL))
);
