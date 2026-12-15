ALTER TABLE assessments ADD COLUMN pilot_single_reviewer boolean NOT NULL DEFAULT false;
ALTER TABLE assessments ADD CONSTRAINT assessment_pilot_review_requires_note
  CHECK (NOT pilot_single_reviewer OR moderated_at IS NULL OR length(btrim(moderation_note)) >= 3);
