ALTER TABLE departure_handovers
  ADD COLUMN gate_event_id uuid UNIQUE REFERENCES gate_events(id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT departure_handover_gate_evidence_kind CHECK (
    gate_event_id IS NULL OR (
      outcome IN ('handed_over', 'departed_independently') AND evidence_method = 'in_person_verification'
    )
  );

CREATE FUNCTION guard_pickup_exit_handover_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.gate_event_id IS NOT NULL AND (
    NEW.gate_event_id IS DISTINCT FROM OLD.gate_event_id OR NEW.school_id IS DISTINCT FROM OLD.school_id OR
    NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.plan_id IS DISTINCT FROM OLD.plan_id OR
    NEW.recorded_by IS DISTINCT FROM OLD.recorded_by OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
  ) THEN
    RAISE EXCEPTION 'Pickup exit evidence cannot be reassigned' USING ERRCODE = '23514';
  END IF;
  IF NEW.gate_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_events event
    JOIN students learner ON learner.id = event.student_id AND learner.school_id = NEW.school_id
    JOIN departure_plans plan ON plan.id = NEW.plan_id AND plan.school_id = NEW.school_id AND plan.student_id = learner.id
    WHERE event.id = NEW.gate_event_id AND learner.id = NEW.student_id AND event.direction = 'out'
      AND event.source = 'gatekeeper' AND event.recorded_by = NEW.recorded_by AND event.occurred_at = NEW.occurred_at
  ) THEN
    RAISE EXCEPTION 'A pickup handover needs its exact gate exit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER departure_handover_gate_evidence_guard
  AFTER INSERT OR UPDATE ON departure_handovers DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION guard_pickup_exit_handover_evidence();
