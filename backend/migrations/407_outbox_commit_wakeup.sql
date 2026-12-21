-- A committed accepted outbox insert wakes the bounded publisher. The empty
-- payload reveals no aggregate, account or institution data. PostgreSQL
-- coalesces identical notifications within a transaction and releases them
-- only after commit; rollback cannot produce a wake. The outbox and its
-- durable delivery cursor remain the authority even if a wake is missed.
CREATE FUNCTION notify_pending_campus_outbox() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  PERFORM pg_notify('thatcampus_outbox_pending_v1','');
  RETURN NEW;
END $$;
CREATE TRIGGER campus_outbox_commit_wakeup AFTER INSERT ON event_outbox
FOR EACH ROW EXECUTE FUNCTION notify_pending_campus_outbox();
REVOKE ALL ON FUNCTION notify_pending_campus_outbox() FROM PUBLIC;
