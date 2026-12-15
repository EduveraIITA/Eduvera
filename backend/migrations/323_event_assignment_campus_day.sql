-- Event permissions begin on the institution's local day, independent of the database session zone.
DO $$
DECLARE definition text;
DECLARE anchor text := E'e.title AS scope_label,\n    a.assigned_at::date AS starts_on,';
BEGIN
  SELECT regexp_replace(pg_get_viewdef('staff_role_bindings'::regclass,true), ';[[:space:]]*$', '') INTO definition;
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Event assignment start-date clause missing';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW staff_role_bindings AS ' || replace(definition, anchor,
    E'e.title AS scope_label,\n    campus_permission_date(a.school_id, a.assigned_at) AS starts_on,');
END $$;
