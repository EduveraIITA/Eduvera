DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $payment$
    SELECT CASE WHEN event_name='finance.counter_payment.recorded'
      THEN aggregate_kind='fee_payment' AND aggregate::text=event_payload->>'payment_id'
        AND EXISTS(SELECT 1 FROM fee_payments p WHERE p.school_id=institution AND p.id=aggregate)
      ELSE (%s) END
    $payment$
  $definition$,previous_body);
END $$;
