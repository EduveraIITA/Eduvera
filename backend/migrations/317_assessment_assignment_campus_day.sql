-- Match the reader's institution-local permission calendar. A database session
-- date can already be tomorrow when the examiner's institution is still today.
DO $$
DECLARE definition text;
DECLARE anchor text := E'x.title AS scope_label,\n    a.assigned_at::date AS starts_on,';
BEGIN
  SELECT regexp_replace(pg_get_viewdef('staff_role_bindings'::regclass,true), ';[[:space:]]*$', '') INTO definition;
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Assessment assignment start-date clause missing';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW staff_role_bindings AS ' || replace(definition, anchor,
    E'x.title AS scope_label,\n    campus_permission_date(a.school_id, a.assigned_at) AS starts_on,');
END $$;
