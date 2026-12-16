ALTER TABLE institution_campuses
  ADD COLUMN next_calendar_id uuid,
  ADD COLUMN calendar_change_on date,
  ADD COLUMN calendar_change_at timestamptz,
  ADD CONSTRAINT institution_campuses_next_calendar_fk FOREIGN KEY (school_id, next_calendar_id)
    REFERENCES academic_calendars (school_id, id),
  ADD CONSTRAINT institution_campuses_calendar_change_date CHECK (
    (calendar_change_on IS NULL) = (calendar_change_at IS NULL) AND (calendar_change_on IS NOT NULL OR next_calendar_id IS NULL));

ALTER TABLE academic_programmes
  ADD COLUMN next_calendar_id uuid,
  ADD COLUMN calendar_change_on date,
  ADD COLUMN calendar_change_at timestamptz,
  ADD CONSTRAINT academic_programmes_next_calendar_fk FOREIGN KEY (school_id, next_calendar_id)
    REFERENCES academic_calendars (school_id, id),
  ADD CONSTRAINT academic_programmes_calendar_change_date CHECK (
    (calendar_change_on IS NULL) = (calendar_change_at IS NULL) AND (calendar_change_on IS NOT NULL OR next_calendar_id IS NULL));
