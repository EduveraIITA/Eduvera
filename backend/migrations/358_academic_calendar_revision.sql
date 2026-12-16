-- Existing calendar IDs and names remain intact.
ALTER TABLE academic_calendars
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE TRIGGER academic_calendars_revision_guard
  BEFORE UPDATE ON academic_calendars
  FOR EACH ROW EXECUTE FUNCTION bump_school_catalog_revision();
