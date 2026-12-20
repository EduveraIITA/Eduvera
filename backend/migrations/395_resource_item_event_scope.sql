DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $resource$
    SELECT CASE WHEN event_name='resource_item.reservation_changed'
      THEN aggregate_kind='resource_reservation' AND aggregate::text=event_payload->>'id' AND EXISTS(SELECT 1 FROM resource_reservations r WHERE r.school_id=institution AND r.id=aggregate AND r.revision >= (event_payload->>'revision')::int)
      WHEN event_name='resource_item.condition_recorded'
      THEN aggregate_kind='resource_condition_check' AND aggregate::text=event_payload->>'id' AND EXISTS(SELECT 1 FROM resource_condition_checks c WHERE c.school_id=institution AND c.id=aggregate)
      ELSE (%s) END
    $resource$
  $definition$,previous_body);
END $$;
