-- Existing published versions keep their original institution-clock behavior.
-- New publications retain the exact dated bindings used for conflict checks.
ALTER TABLE schedule_periods
  ADD COLUMN operating_clocks jsonb,
  ADD CONSTRAINT schedule_periods_operating_clocks_object
    CHECK (operating_clocks IS NULL OR jsonb_typeof(operating_clocks) = 'object');
