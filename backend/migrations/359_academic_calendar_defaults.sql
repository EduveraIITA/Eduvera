-- Defaults guide new authoring. Existing classes, periods and offerings keep their exact bindings.
ALTER TABLE institution_campuses
  ADD COLUMN default_calendar_id uuid,
  ADD CONSTRAINT institution_campuses_default_calendar_fk FOREIGN KEY (school_id, default_calendar_id)
    REFERENCES academic_calendars (school_id, id);

ALTER TABLE academic_programmes
  ADD COLUMN default_calendar_id uuid,
  ADD CONSTRAINT academic_programmes_default_calendar_fk FOREIGN KEY (school_id, default_calendar_id)
    REFERENCES academic_calendars (school_id, id);
