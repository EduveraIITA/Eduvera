CREATE TABLE notification_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth_secret text NOT NULL,
  enabled_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX notification_push_active_recipient_idx ON notification_push_subscriptions(user_id,enabled_at) WHERE revoked_at IS NULL;
CREATE TABLE notification_push_deliveries (
  subscription_id uuid NOT NULL REFERENCES notification_push_subscriptions(id) ON DELETE CASCADE,
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  state text NOT NULL CHECK(state IN ('sending','accepted','unknown','cancelled')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(subscription_id,notification_id)
);
