-- An issue records its reviewed due clock. Older loans keep their accepted instants.
ALTER TABLE resource_loans ADD COLUMN due_timezone varchar(80);
