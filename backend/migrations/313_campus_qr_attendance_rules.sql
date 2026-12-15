CREATE TABLE campus_qr_attendance_rule_revisions (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  institution_revision integer NOT NULL CHECK (institution_revision >= 0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  opens_before_minutes integer CHECK (opens_before_minutes BETWEEN 0 AND 240),
  closes_after_minutes integer CHECK (closes_after_minutes BETWEEN 0 AND 1440),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, campus_id, revision),
  UNIQUE (school_id, actor_id, request_id),
  FOREIGN KEY (campus_id, school_id) REFERENCES institution_campuses(id, school_id),
  CHECK ((opens_before_minutes IS NULL) = (closes_after_minutes IS NULL))
);
