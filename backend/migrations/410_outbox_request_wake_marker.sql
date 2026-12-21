-- A process that uses managed request-woken delivery opts in on its pooled
-- connection. The notice is only a transaction-local signal, carries no data,
-- and never replaces the committed PostgreSQL outbox or its existing NOTIFY.
CREATE OR REPLACE FUNCTION notify_pending_campus_outbox() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  PERFORM pg_notify('thatcampus_outbox_pending_v1','');
  IF current_setting('thatcampus.request_wake_enabled',true)='on'
     AND current_setting('thatcampus.request_wake_marked',true) IS DISTINCT FROM '1' THEN
    PERFORM set_config('thatcampus.request_wake_marked','1',true);
    RAISE NOTICE USING ERRCODE='TC001', MESSAGE='thatcampus accepted outbox wake';
  END IF;
  RETURN NEW;
END $$;
