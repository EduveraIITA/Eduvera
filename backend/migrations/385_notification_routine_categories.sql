-- Expand optional routine notifications without permitting users to hide required work.
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_muted_categories_check;
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_muted_categories_check CHECK (
  muted_categories <@ ARRAY['equipment_activity','accommodation_activity','fee_activity','dining_activity','repair_activity','feedback_activity','announcement_activity']::text[]
  AND cardinality(muted_categories) <= 7
  AND array_position(muted_categories,NULL) IS NULL
);
ALTER TABLE notifications DROP CONSTRAINT notification_optional_routine_category;
ALTER TABLE notifications ADD CONSTRAINT notification_optional_routine_category CHECK (
  routine_category IS NULL OR (NOT attention_eligible AND routine_category IN ('equipment_activity','accommodation_activity','fee_activity','dining_activity','repair_activity','feedback_activity','announcement_activity'))
);
UPDATE notifications bell SET routine_category='announcement_activity'
FROM school_notices notice
WHERE bell.metadata->>'notice_id'=notice.id::text
  AND bell.dedupe_key LIKE 'notice:%:recipient:%' AND bell.dedupe_key NOT LIKE '%:cancelled:%'
  AND notice.response_mode='information' AND notice.priority='normal' AND NOT bell.attention_eligible;
