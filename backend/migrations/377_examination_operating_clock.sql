-- Preserve exact venue clocks on new or explicitly reviewed arrangements.
-- Historical occurrence evidence remains the fallback for older examinations.
ALTER TABLE assessments ADD COLUMN operating_timezone varchar(80);
ALTER TABLE assessment_sittings ADD COLUMN roster_local_date date;
