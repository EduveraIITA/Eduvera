ALTER TABLE gate_movement_corrections
  ADD COLUMN pickup_handover_id uuid UNIQUE REFERENCES departure_handovers(id),
  ADD COLUMN reviewed_plan_revision integer CHECK (reviewed_plan_revision > 0),
  ADD COLUMN replacement_plan_id uuid UNIQUE,
  ADD COLUMN replacement_plan_state text CHECK (replacement_plan_state IN ('planned', 'exception')),
  ADD FOREIGN KEY (school_id,replacement_plan_id) REFERENCES departure_plans(school_id,id),
  ADD CONSTRAINT gate_pickup_correction_complete CHECK (
    num_nonnulls(pickup_handover_id,reviewed_plan_revision,replacement_plan_id,replacement_plan_state) IN (0,4)
    AND (pickup_handover_id IS NULL OR student_event_id IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION guard_gate_movement_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Gate corrections retain their original audit evidence' USING ERRCODE='23514';
  END IF;
  IF NEW.student_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_events event JOIN students student ON student.id=event.student_id
    WHERE event.id=NEW.student_event_id AND student.school_id=NEW.school_id AND event.occurred_at<=NEW.recorded_at
      AND ((event.direction='in' AND NEW.pickup_handover_id IS NULL) OR
        (event.direction='out' AND EXISTS (
          SELECT 1 FROM departure_handovers handover
          JOIN departure_plans source ON source.school_id=handover.school_id AND source.id=handover.plan_id
          JOIN departure_plans replacement ON replacement.school_id=source.school_id
            AND replacement.id=NEW.replacement_plan_id AND replacement.supersedes_plan_id=source.id
          WHERE handover.id=NEW.pickup_handover_id AND handover.gate_event_id=event.id
            AND handover.school_id=NEW.school_id AND handover.student_id=event.student_id
            AND source.state='completed' AND source.revision=NEW.reviewed_plan_revision AND NOT source.is_current
            AND replacement.student_id=event.student_id AND replacement.service_date=source.service_date
            AND replacement.revision=source.revision+1 AND replacement.state=NEW.replacement_plan_state
            AND replacement.is_current
        )))
  ) OR NEW.staff_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_staff_events event WHERE event.id=NEW.staff_event_id
      AND event.school_id=NEW.school_id AND event.occurred_at<=NEW.recorded_at
  ) THEN
    RAISE EXCEPTION 'A gate correction needs its exact eligible campus movement' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE residential_outing_receipts DROP CONSTRAINT residential_outing_return_correction_receipt;
ALTER TABLE residential_outing_receipts ADD CONSTRAINT residential_outing_gate_correction_receipt CHECK (
  gate_correction_id IS NULL OR (gate_correction_id=command_id AND state IN ('away','approved'))
);
