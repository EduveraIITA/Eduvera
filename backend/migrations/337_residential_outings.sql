-- A temporary outing retains the occupied stay and its room allocation.
CREATE TABLE residential_outings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id),
  stay_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id),
  authority_id uuid NOT NULL REFERENCES departure_collection_authorities(id),
  guardian_user_id uuid NOT NULL REFERENCES users(id),
  pickup_from timestamptz NOT NULL,
  pickup_until timestamptz NOT NULL,
  return_by timestamptz NOT NULL,
  destination varchar(300) NOT NULL CHECK (length(trim(destination)) >= 3),
  reason varchar(500) NOT NULL CHECK (length(trim(reason)) >= 3),
  state varchar(20) NOT NULL CHECK (state IN ('submitted','approved','declined','withdrawn','cancelled','away','returned')),
  revision integer NOT NULL CHECK (revision > 0),
  decided_by uuid REFERENCES users(id),
  decision_note varchar(500),
  decided_at timestamptz,
  departed_at timestamptz,
  returned_at timestamptz,
  exit_event_id uuid REFERENCES gate_events(id),
  return_event_id uuid REFERENCES gate_events(id),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (stay_id,school_id) REFERENCES accommodation_stays(id,school_id),
  UNIQUE (id,school_id),
  UNIQUE (exit_event_id),
  UNIQUE (return_event_id),
  CHECK (pickup_from < pickup_until AND pickup_until <= return_by),
  CHECK ((state IN ('away','returned')) = (departed_at IS NOT NULL AND exit_event_id IS NOT NULL)),
  CHECK ((state = 'returned') = (returned_at IS NOT NULL AND return_event_id IS NOT NULL)),
  CHECK (returned_at IS NULL OR returned_at >= departed_at)
);
CREATE INDEX residential_outings_student_idx ON residential_outings(school_id, student_id, pickup_from DESC, id);
CREATE INDEX residential_outings_guardian_idx ON residential_outings(school_id, guardian_user_id, pickup_from DESC, id);
CREATE INDEX residential_outings_return_idx ON residential_outings(school_id, return_by, id) WHERE state = 'away';

CREATE TABLE residential_outing_receipts (
  school_id uuid NOT NULL,
  command_id uuid NOT NULL,
  outing_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  input_hash char(64) NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  state varchar(20) NOT NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (school_id,command_id),
  UNIQUE (school_id,outing_id,revision),
  FOREIGN KEY (outing_id,school_id) REFERENCES residential_outings(id,school_id)
);
CREATE TRIGGER residential_outing_receipts_immutable
  BEFORE UPDATE OR DELETE ON residential_outing_receipts
  FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='accommodation_stays'::regclass;
  EXECUTE format('ALTER TABLE residential_outings OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER TABLE residential_outing_receipts OWNER TO %I',runtime_owner);
END $$;
