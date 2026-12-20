-- The existing recipient preference and bell rows retain account-owned delivery
-- state. Email is opt-in, begins at the opt-in time, and never retries uncertainty.
ALTER TABLE notification_preferences ADD COLUMN email_enabled_at timestamptz;
ALTER TABLE notifications ADD COLUMN email_delivery_state text CHECK(email_delivery_state IN ('sending','accepted','unknown','cancelled'));
ALTER TABLE notifications ADD COLUMN email_delivery_at timestamptz;
CREATE INDEX notification_email_pending_idx ON notifications(recipient_id,created_at,id)
  WHERE email_delivery_state IS NULL AND read_at IS NULL;
