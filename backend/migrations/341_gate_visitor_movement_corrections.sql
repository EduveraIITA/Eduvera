ALTER TABLE gate_visitors
  ADD COLUMN decision_revision integer CHECK(decision_revision>0),
  ADD COLUMN entry_revision integer CHECK(entry_revision>0),
  ADD COLUMN exit_revision integer CHECK(exit_revision>0),
  ADD UNIQUE(school_id,id);

UPDATE gate_visitors SET
  decision_revision=CASE WHEN decided_at IS NOT NULL AND decided_by IS NOT NULL
    THEN greatest(1,revision-(checked_in_at IS NOT NULL)::int-(checked_out_at IS NOT NULL)::int) END,
  entry_revision=CASE WHEN checked_in_at IS NOT NULL THEN greatest(1,revision-(checked_out_at IS NOT NULL)::int) END,
  exit_revision=CASE WHEN checked_out_at IS NOT NULL THEN revision END;

CREATE TABLE gate_visitor_movement_corrections (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL,
  visitor_id uuid NOT NULL,
  direction text NOT NULL CHECK(direction IN ('in','out')),
  source_revision integer NOT NULL CHECK(source_revision>0),
  movement_revision integer NOT NULL CHECK(movement_revision>0 AND movement_revision<=source_revision),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL CHECK(occurred_at<=recorded_at),
  resulting_revision integer NOT NULL CHECK(resulting_revision=source_revision+1),
  resulting_state text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),
  FOREIGN KEY(school_id,visitor_id) REFERENCES gate_visitors(school_id,id),
  UNIQUE(school_id,visitor_id,direction,movement_revision),
  CHECK((direction='in' AND resulting_state='approved') OR (direction='out' AND resulting_state='inside'))
);
CREATE INDEX gate_visitor_correction_history ON gate_visitor_movement_corrections(school_id,occurred_at DESC,id);
CREATE TRIGGER gate_visitor_correction_immutable BEFORE UPDATE OR DELETE ON gate_visitor_movement_corrections
  FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
ALTER TABLE gate_visitor_movement_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_visitor_movement_corrections FROM PUBLIC;
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='gate_visitors'::regclass;
  EXECUTE format('ALTER TABLE gate_visitor_movement_corrections OWNER TO %I',runtime_owner);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON gate_visitor_movement_corrections FROM anon; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON gate_visitor_movement_corrections FROM authenticated; END IF;
END $$;
