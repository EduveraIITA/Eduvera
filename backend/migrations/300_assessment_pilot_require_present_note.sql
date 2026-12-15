ALTER TABLE assessments DROP CONSTRAINT assessment_pilot_review_requires_note;
ALTER TABLE assessments ADD CONSTRAINT assessment_pilot_review_requires_note
  CHECK (NOT pilot_single_reviewer OR moderated_at IS NULL OR COALESCE(length(btrim(moderation_note)), 0) >= 3);
