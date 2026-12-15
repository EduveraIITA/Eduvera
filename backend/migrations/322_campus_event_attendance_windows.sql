CREATE TABLE campus_event_attendance_window_revisions (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  institution_revision integer NOT NULL CHECK (institution_revision >= 0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  event_entry_hours_before integer CHECK (event_entry_hours_before BETWEEN 0 AND 168),
  event_staff_hours_after integer CHECK (event_staff_hours_after BETWEEN 0 AND 720),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, campus_id, revision),
  UNIQUE (school_id, actor_id, request_id),
  FOREIGN KEY (campus_id, school_id) REFERENCES institution_campuses(id, school_id),
  CHECK ((event_entry_hours_before IS NULL) = (event_staff_hours_after IS NULL))
);

DO $$
DECLARE definition text;
DECLARE anchor text := 'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'']';
BEGIN
  SELECT pg_get_functiondef('staff_role_allowed_permissions(text)'::regprocedure) INTO definition;
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Campus role permission clause missing';
  END IF;
  EXECUTE replace(definition, anchor,
    'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'',''events.campus.attendance_window.manage'']');
END $$;
