-- Retain the reviewed event and session clocks alongside their accepted instants.
-- Older records keep their original instants; existing session footprints remain
-- the evidence for their historical clock.
ALTER TABLE campus_events ADD COLUMN operating_timezone varchar(80);
ALTER TABLE campus_event_sessions ADD COLUMN operating_timezone varchar(80);
