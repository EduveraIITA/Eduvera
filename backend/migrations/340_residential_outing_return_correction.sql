-- Reopening an outing retains the original return through the immutable Gate
-- correction and the new outing receipt.
ALTER TABLE residential_outing_receipts
  ADD COLUMN gate_correction_id uuid UNIQUE REFERENCES gate_movement_corrections(id),
  ADD CONSTRAINT residential_outing_return_correction_receipt CHECK (
    gate_correction_id IS NULL OR (gate_correction_id=command_id AND state='away')
  );
