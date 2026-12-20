DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $route$
    SELECT CASE WHEN event_name='transport.route.changed'
      THEN aggregate_kind='transport_route' AND aggregate::text=event_payload->>'route_id'
        AND EXISTS(SELECT 1 FROM transport_routes r WHERE r.school_id=institution AND r.id=aggregate AND r.revision >= (event_payload->>'revision')::int)
      ELSE (%s) END
    $route$
  $definition$,previous_body);
END $$;
