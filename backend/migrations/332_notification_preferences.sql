CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  muted_categories text[] NOT NULL CHECK (
    muted_categories <@ ARRAY['equipment_activity','accommodation_activity']::text[]
    AND cardinality(muted_categories) <= 2
    AND array_position(muted_categories,NULL) IS NULL
  ),
  updated_at timestamptz NOT NULL
);

ALTER TABLE notifications ADD COLUMN routine_category text;
ALTER TABLE notifications ADD CONSTRAINT notification_optional_routine_category CHECK (
  routine_category IS NULL OR (
    NOT attention_eligible AND routine_category IN ('equipment_activity','accommodation_activity')
  )
);

-- Only classify earlier entries with the same authoritative domain event
-- provenance. Other rows retain their original mandatory bell behavior.
UPDATE notifications notice
SET routine_category=CASE event.event_type
  WHEN 'resources.updated' THEN 'equipment_activity'
  WHEN 'accommodation.updated' THEN 'accommodation_activity' END
FROM event_outbox event
WHERE notice.dedupe_key='event:' || event.id::text AND NOT notice.attention_eligible
  AND ((event.event_type='resources.updated' AND event.aggregate_type='resource_loan'
      AND event.payload->>'action' IN ('issued','return_recorded','return_corrected'))
    OR (event.event_type='accommodation.updated' AND event.aggregate_type='accommodation_stay'));
