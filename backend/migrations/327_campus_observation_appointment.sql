-- Keep the existing scope constraint and extend only the campus allowlist.
DO $$
DECLARE definition text;
DECLARE anchor text := 'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'',''events.campus.attendance_window.manage'',''schedule.campus.daily_deadline.manage'']';
BEGIN
  SELECT pg_get_functiondef('staff_role_allowed_permissions(text)'::regprocedure) INTO definition;
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'Campus role permission clause missing'; END IF;
  EXECUTE replace(definition, anchor,
    'WHEN ''campus'' THEN ARRAY[''schedule.scope.view'',''schedule.campus.terms.manage'',''schedule.campus.qr.manage'',''insights.campus.view'',''events.campus.attendance_window.manage'',''schedule.campus.daily_deadline.manage'',''events.campus.observation_window.manage'']');
END $$;
