-- Preserve the accepted lesson clock for new scheduled attendance registers.
-- Historic registers retain the institution-clock fallback that was used when
-- they were materialized. Existing canonical occurrences are never rewritten.
ALTER TABLE attendance_session_registers
  ADD COLUMN operating_clock jsonb,
  ADD CONSTRAINT attendance_session_operating_clock_shape CHECK (
    operating_clock IS NULL OR (
      jsonb_typeof(operating_clock) = 'object'
      AND operating_clock ?& ARRAY['timezone','campus_id','starts_at','ends_at']
    )
  );
