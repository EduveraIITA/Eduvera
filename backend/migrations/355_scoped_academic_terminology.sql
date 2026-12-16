ALTER TABLE academic_programmes
  ADD COLUMN IF NOT EXISTS terminology jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT academic_programmes_terminology_object CHECK (jsonb_typeof(terminology) = 'object');

ALTER TABLE institution_campuses
  ADD COLUMN IF NOT EXISTS terminology jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT institution_campuses_terminology_object CHECK (jsonb_typeof(terminology) = 'object');
