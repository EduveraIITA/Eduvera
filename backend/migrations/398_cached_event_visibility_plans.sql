-- Preserve the published authorization predicates while letting each database
-- session reuse their execution plans. SQL-language wrappers in the historical
-- visibility chain repeatedly initialize nested plans for each bell/event row.
-- PL/pgSQL's cached scalar query plans avoid that startup cost. The original
-- SELECT, signatures, security mode, cost, search path, owner and grants remain.
DO $migration$
DECLARE
  fn record;
  body text;
BEGIN
  FOR fn IN
    SELECT p.oid,p.proname,p.prosrc,pg_get_function_identity_arguments(p.oid) AS arguments,
      p.provolatile,p.prosecdef,p.proisstrict,p.proparallel,p.procost,p.proconfig,
      p.proargdefaults,p.prorettype
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    JOIN pg_language l ON l.oid=p.prolang
    WHERE n.nspname='public' AND l.lanname='sql' AND (
      (p.proname ~ '^event_user_is_authorized(_before_.*)?$'
        AND p.proargtypes='2950 25 3802 2950'::oidvector)
      OR (p.proname ~ '^notification_(is_currently_visible(_before_.*)?|event_is_currently_visible|event_visibility_before_.*)$'
        AND p.proargtypes='2950 2950'::oidvector)
    )
  LOOP
    IF fn.provolatile<>'s' OR fn.prosecdef OR fn.proisstrict OR fn.proparallel<>'u'
      OR fn.procost<>100 OR fn.proconfig IS DISTINCT FROM ARRAY['search_path=public']::text[]
      OR fn.proargdefaults IS NOT NULL OR fn.prorettype<>'boolean'::regtype
      OR fn.prosrc !~* '^[[:space:]]*SELECT[[:space:]]' THEN
      RAISE EXCEPTION 'Unexpected visibility function contract: %',fn.proname;
    END IF;
    -- SQL named parameters defer to a matching column name. Match that rule
    -- in the cached PL/pgSQL expression and keep the exact predicate text.
    body := E'#variable_conflict use_column\nBEGIN\n  RETURN ('
      || regexp_replace(regexp_replace(fn.prosrc,'[[:space:]]+$',''),';$','') || E');\nEND;';
    EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public AS %L',
      fn.proname,fn.arguments,body);
  END LOOP;
END
$migration$;
