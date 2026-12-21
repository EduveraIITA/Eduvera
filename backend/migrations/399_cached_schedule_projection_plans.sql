-- Reuse the exact date-scoped timetable query plans inside a database session.
-- Repeated academic and attendance scans used to initialize the same nested
-- SQL-language schedule projections for every date. The return shape, query,
-- search path, calling rights and historical occurrence semantics are retained.
DO $migration$
DECLARE fn record; body text;
BEGIN
  FOR fn IN SELECT p.oid,p.proname,p.prosrc,pg_get_function_identity_arguments(p.oid) AS arguments,pg_get_function_result(p.oid) AS result,
    p.provolatile,p.prosecdef,p.proisstrict,p.proparallel,p.procost,p.prorows,p.proconfig
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
    WHERE n.nspname='public' AND l.lanname='sql' AND p.proname IN ('effective_school_schedule','planned_school_schedule_v2','legacy_effective_school_schedule')
    AND p.proargtypes='2950 1082'::oidvector
  LOOP
    IF fn.provolatile<>'s' OR fn.prosecdef OR fn.proisstrict OR fn.proparallel<>'u' OR fn.procost<>100 OR fn.prorows<>1000
      OR (fn.proconfig IS NOT NULL AND fn.proconfig IS DISTINCT FROM ARRAY['search_path=public']::text[]) THEN RAISE EXCEPTION 'Unexpected schedule function contract: %',fn.proname; END IF;
    body := E'#variable_conflict use_column\nBEGIN\n  RETURN QUERY '
      || regexp_replace(regexp_replace(fn.prosrc,'[[:space:]]+$',''),';$','') || E';\nEND;';
    EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql STABLE SECURITY INVOKER %s AS %L',fn.proname,fn.arguments,fn.result,
      CASE WHEN fn.proconfig IS NULL THEN '' ELSE 'SET search_path=public' END,body);
  END LOOP;
END
$migration$;
