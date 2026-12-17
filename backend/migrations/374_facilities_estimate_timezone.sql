-- Expected finish clocks belong to immutable repair receipts.
ALTER TABLE facilities_repair_receipts ADD COLUMN expected_finish_timezone varchar(80);
ALTER TABLE facilities_repair_receipts ADD CONSTRAINT facilities_estimate_timezone_requires_finish
  CHECK (expected_finish_timezone IS NULL OR expected_finish_at IS NOT NULL);
