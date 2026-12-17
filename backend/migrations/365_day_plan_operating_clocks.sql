ALTER TABLE day_plan_periods
  ADD COLUMN operating_clock jsonb,
  ADD CONSTRAINT day_plan_period_operating_clock_shape CHECK (
    operating_clock IS NULL OR (
      jsonb_typeof(operating_clock) = 'object'
      AND operating_clock ?& ARRAY['timezone','campus_id','starts_at','ends_at']
    )
  );
