-- A reviewed destination clock belongs to the visit revision.
-- Older visits retain their recorded instants and their legacy display fallback.
ALTER TABLE gate_visit_arrangements ADD COLUMN schedule_timezone varchar(80);
