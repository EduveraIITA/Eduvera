CREATE TABLE campus_daily_register_deadline_revisions (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  campus_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  institution_revision integer NOT NULL CHECK (institution_revision >= 0),
  request_id uuid NOT NULL,
  institution_time_zone text NOT NULL,
  campus_time_zone text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  cutoff time CHECK (cutoff < time '24:00' AND EXTRACT(second FROM cutoff) = 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, campus_id, revision),
  UNIQUE (school_id, actor_id, request_id),
  FOREIGN KEY (campus_id, school_id) REFERENCES institution_campuses(id, school_id)
);

DO $$
DECLARE definition text;
DECLARE anchor text := 'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'',''events.campus.attendance_window.manage'']';
BEGIN
  SELECT pg_get_functiondef('staff_role_allowed_permissions(text)'::regprocedure) INTO definition;
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'Campus role permission clause missing'; END IF;
  EXECUTE replace(definition, anchor,
    'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'',''events.campus.attendance_window.manage'',''schedule.campus.daily_deadline.manage'']');
END $$;
