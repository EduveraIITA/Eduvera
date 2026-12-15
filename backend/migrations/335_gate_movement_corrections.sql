CREATE TABLE gate_movement_corrections (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools(id),
  student_event_id uuid UNIQUE REFERENCES gate_events(id),
  staff_event_id uuid UNIQUE REFERENCES gate_staff_events(id),
  actor_user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  recorded_at timestamptz NOT NULL,
  CHECK (num_nonnulls(student_event_id, staff_event_id) = 1)
);

CREATE FUNCTION guard_gate_movement_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Gate corrections retain their original audit evidence' USING ERRCODE='23514';
  END IF;
  IF NEW.student_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_events event JOIN students student ON student.id=event.student_id
    WHERE event.id=NEW.student_event_id AND student.school_id=NEW.school_id
      AND event.direction='in' AND event.occurred_at<=NEW.recorded_at
  ) OR NEW.staff_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_staff_events event WHERE event.id=NEW.staff_event_id
      AND event.school_id=NEW.school_id AND event.occurred_at<=NEW.recorded_at
  ) THEN
    RAISE EXCEPTION 'A gate correction needs its exact eligible campus movement' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER gate_movement_correction_guard
  BEFORE INSERT OR UPDATE OR DELETE ON gate_movement_corrections
  FOR EACH ROW EXECUTE FUNCTION guard_gate_movement_correction();

CREATE FUNCTION gate_movement_is_effective(student_event uuid, staff_event uuid, as_of timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM gate_movement_corrections correction
    WHERE correction.recorded_at<=as_of AND
      (correction.student_event_id=student_event OR correction.staff_event_id=staff_event)
  )
$$;

ALTER TABLE gate_movement_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_movement_corrections FROM PUBLIC;
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='gate_events'::regclass;
  EXECUTE format('ALTER TABLE gate_movement_corrections OWNER TO %I', runtime_owner);
  EXECUTE format('ALTER FUNCTION gate_movement_is_effective(uuid,uuid,timestamptz) OWNER TO %I',runtime_owner);
  REVOKE ALL ON FUNCTION gate_movement_is_effective(uuid,uuid,timestamptz) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON gate_movement_corrections FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON gate_movement_corrections FROM authenticated; END IF;
END $$;
