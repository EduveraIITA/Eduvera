-- Keep the original decision and movement revision even when an older writer
-- has no knowledge of the correction metadata. Imported rows with explicit
-- version fields retain the captured historical values.
UPDATE gate_visitors SET
  decision_revision=COALESCE(decision_revision,CASE WHEN decided_at IS NOT NULL AND decided_by IS NOT NULL
    THEN greatest(1,revision-(checked_in_at IS NOT NULL)::int-(checked_out_at IS NOT NULL)::int) END),
  entry_revision=COALESCE(entry_revision,CASE WHEN checked_in_at IS NOT NULL
    THEN greatest(1,revision-(checked_out_at IS NOT NULL)::int) END),
  exit_revision=COALESCE(exit_revision,CASE WHEN checked_out_at IS NOT NULL THEN revision END)
WHERE decision_revision IS NULL AND decided_at IS NOT NULL AND decided_by IS NOT NULL
  OR entry_revision IS NULL AND checked_in_at IS NOT NULL
  OR exit_revision IS NULL AND checked_out_at IS NOT NULL;

CREATE FUNCTION stamp_gate_visitor_observation_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.decided_at IS NOT NULL AND NEW.decided_by IS NOT NULL AND NEW.decision_revision IS NULL THEN
      NEW.decision_revision:=NEW.revision;
    END IF;
    IF NEW.checked_in_at IS NOT NULL AND NEW.entry_revision IS NULL THEN NEW.entry_revision:=NEW.revision; END IF;
    IF NEW.checked_out_at IS NOT NULL AND NEW.exit_revision IS NULL THEN NEW.exit_revision:=NEW.revision; END IF;
  ELSE
    IF NEW.decided_at IS NOT NULL AND NEW.decided_by IS NOT NULL AND OLD.decided_at IS DISTINCT FROM NEW.decided_at THEN
      NEW.decision_revision:=NEW.revision;
    END IF;
    IF NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at THEN
      NEW.entry_revision:=CASE WHEN NEW.checked_in_at IS NOT NULL THEN NEW.revision END;
    END IF;
    IF NEW.checked_out_at IS DISTINCT FROM OLD.checked_out_at THEN
      NEW.exit_revision:=CASE WHEN NEW.checked_out_at IS NOT NULL THEN NEW.revision END;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER gate_visitor_stamp_observation_revision
  BEFORE INSERT OR UPDATE ON gate_visitors
  FOR EACH ROW EXECUTE FUNCTION stamp_gate_visitor_observation_revision();
