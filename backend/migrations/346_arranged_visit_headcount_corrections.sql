ALTER TABLE gate_visit_arrangement_revisions
 ADD COLUMN corrected_movement_command_id uuid REFERENCES gate_visit_arrangement_revisions(command_id),
 ADD COLUMN correction_reason text,
 ADD CONSTRAINT gate_visit_count_correction_detail CHECK (
   (correction_reason IS NULL AND corrected_movement_command_id IS NULL) OR
   (correction_reason IS NOT NULL AND corrected_movement_command_id IS NOT NULL AND action='movement_recorded'
    AND length(btrim(correction_reason)) BETWEEN 3 AND 500 AND corrected_movement_command_id<>command_id)
 );

CREATE FUNCTION guard_gate_visit_count_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.corrected_movement_command_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM gate_visit_arrangement_revisions previous
  JOIN gate_visit_arrangement_revisions source ON source.command_id=NEW.corrected_movement_command_id
    AND source.school_id=previous.school_id AND source.visit_id=previous.visit_id AND source.action='movement_recorded'
  WHERE previous.school_id=NEW.school_id AND previous.visit_id=NEW.visit_id AND previous.revision=NEW.revision-1
   AND previous.snapshot->>'last_movement_command_id'=source.command_id::text
   AND NEW.snapshot->>'last_movement_command_id'=NEW.command_id::text
   AND source.snapshot->'last_movement_direction'=NEW.snapshot->'last_movement_direction'
   AND source.snapshot->'last_movement_at'=NEW.snapshot->'last_movement_at'
   AND source.snapshot->'last_movement_count'<>NEW.snapshot->'last_movement_count'
 ) THEN
  RAISE EXCEPTION 'A headcount correction must preserve the latest exact observation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER gate_visit_count_correction_guard BEFORE INSERT ON gate_visit_arrangement_revisions
 FOR EACH ROW EXECUTE FUNCTION guard_gate_visit_count_correction();
