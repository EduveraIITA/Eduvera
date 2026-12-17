-- Standalone legacy sessions keep their exact instants. Older materialized
-- weekly dates can still resolve their clock through the retained plan ID.
ALTER TABLE dining_sessions ADD COLUMN serving_timezone varchar(80);
