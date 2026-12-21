-- Thread creation and input checkpoints can change without a run phase
-- transition. Publish through the same private owner receipt.
CREATE FUNCTION assistant_thread_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.title IS NOT DISTINCT FROM OLD.title AND NEW.archived IS NOT DISTINCT FROM OLD.archived THEN RETURN NEW; END IF;
  PERFORM publish_private_owner_change(NEW.school_id,'assistant',NEW.owner_id,NULL,NULL);
  RETURN NEW;
END $$;
CREATE TRIGGER assistant_thread_change_event AFTER INSERT OR UPDATE OF title,archived ON agent_threads
FOR EACH ROW EXECUTE FUNCTION assistant_thread_change_event();
CREATE TRIGGER assistant_input_change_event AFTER INSERT OR UPDATE OF status ON agent_input_requests
FOR EACH ROW EXECUTE FUNCTION assistant_action_change_event();
-- The current progress label is part of the visible run, but never enters the
-- event payload.
CREATE OR REPLACE FUNCTION assistant_run_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tenant uuid; owner_key uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.progress IS NOT DISTINCT FROM OLD.progress THEN RETURN NEW; END IF;
  SELECT school_id,owner_id INTO tenant,owner_key FROM agent_threads WHERE id=NEW.thread_id;
  PERFORM publish_private_owner_change(tenant,'assistant',owner_key,NULL,NULL);
  RETURN NEW;
END $$;
DROP TRIGGER assistant_run_change_event ON agent_runs;
CREATE TRIGGER assistant_run_change_event AFTER INSERT OR UPDATE OF status,progress ON agent_runs
FOR EACH ROW EXECUTE FUNCTION assistant_run_change_event();
