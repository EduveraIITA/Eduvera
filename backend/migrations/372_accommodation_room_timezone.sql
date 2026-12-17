-- Older offers retain their accepted instants without an inferred room clock.
ALTER TABLE accommodation_stays ADD COLUMN room_timezone varchar(80);
