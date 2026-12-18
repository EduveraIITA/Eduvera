-- Learners receive their own reviewed audience snapshot. Historical guardian
-- and staff rows retain their identity, response and delivery history.
ALTER TABLE school_notice_audiences
  DROP CONSTRAINT school_notice_audiences_audience_kind_check,
  DROP CONSTRAINT school_notice_audiences_check,
  ADD CONSTRAINT school_notice_audiences_audience_kind_check CHECK (audience_kind IN ('school_staff','school_guardians','class_guardians','school_learners','class_learners')),
  ADD CONSTRAINT school_notice_audiences_check CHECK (
    (audience_kind IN ('class_guardians','class_learners') AND class_section_id IS NOT NULL) OR
    (audience_kind IN ('school_staff','school_guardians','school_learners') AND class_section_id IS NULL));
ALTER TABLE school_notice_recipients
  DROP CONSTRAINT school_notice_recipients_recipient_role_check,
  DROP CONSTRAINT school_notice_recipients_check,
  ADD CONSTRAINT school_notice_recipients_recipient_role_check CHECK (recipient_role IN ('guardian','staff','admin','student')),
  ADD CONSTRAINT school_notice_recipients_check CHECK (
    (recipient_role='guardian' AND guardian_id IS NOT NULL AND student_id IS NOT NULL) OR
    (recipient_role='student' AND guardian_id IS NULL AND student_id IS NOT NULL) OR
    (recipient_role IN ('staff','admin') AND guardian_id IS NULL AND student_id IS NULL));

CREATE OR REPLACE FUNCTION notice_actor_is_current_manager(
  tenant uuid,
  notice_id uuid,
  actor uuid,
  action text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=public
AS $$
  SELECT action=ANY(ARRAY['messages.view','messages.send']) AND EXISTS (
    SELECT 1
    FROM school_notices notice
    JOIN school_memberships membership
      ON membership.school_id=notice.school_id
      AND membership.user_id=actor
      AND membership.is_active
    JOIN users account
      ON account.id=membership.user_id
      AND account.is_active
    WHERE notice.school_id=tenant
      AND notice.id=notice_id
      AND (
        membership.role='admin'
        OR (
          membership.role='staff'
          AND notice.created_by=actor
          AND EXISTS (
            SELECT 1 FROM school_notice_audiences audience
            WHERE audience.notice_id=notice.id
              AND audience.school_id=notice.school_id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM school_notice_audiences audience
            WHERE audience.notice_id=notice.id
              AND audience.school_id=notice.school_id
              AND (
                audience.audience_kind NOT IN ('class_guardians','class_learners')
                OR audience.class_section_id IS NULL
                OR NOT staff_has_class_permission(
                  notice.school_id,
                  actor,
                  action,
                  audience.class_section_id
                )
              )
          )
        )
      )
  )
$$;

CREATE FUNCTION notice_learner_recipient_is_current(recipient uuid, actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS (
    SELECT 1 FROM school_notice_recipients row
    JOIN students learner ON learner.id=row.student_id AND learner.school_id=row.school_id AND learner.user_id=actor
    JOIN school_memberships membership ON membership.school_id=row.school_id AND membership.user_id=actor
      AND membership.role='student' AND membership.is_active
    JOIN users account ON account.id=actor AND account.is_active
    WHERE row.id=recipient AND row.recipient_role='student' AND row.user_id=actor
  )
$$;

ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_learner_notices;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT event_user_is_authorized_before_learner_notices(event_school_id,event_name,event_payload,candidate_user_id)
    OR (event_name='notice.updated' AND EXISTS (
      SELECT 1 FROM school_notice_recipients recipient
      WHERE recipient.school_id=event_school_id AND recipient.notice_id::text=event_payload->>'notice_id'
        AND (NOT (event_payload ? 'recipient_id') OR recipient.id::text=event_payload->>'recipient_id')
        AND notice_learner_recipient_is_current(recipient.id,candidate_user_id)
    ))
$$;

ALTER FUNCTION notification_is_currently_visible(uuid,uuid) RENAME TO notification_is_currently_visible_before_learner_notices;
CREATE FUNCTION notification_is_currently_visible(notification_id uuid,actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM notifications notification JOIN school_notice_recipients recipient
      ON recipient.id::text=notification.metadata->>'notice_recipient_id' AND recipient.recipient_role='student'
    WHERE notification.id=notification_id AND notification.recipient_id=actor
  ) THEN EXISTS (
    SELECT 1 FROM notifications notification JOIN school_notice_recipients recipient
      ON recipient.id::text=notification.metadata->>'notice_recipient_id'
    WHERE notification.id=notification_id AND notification.recipient_id=actor
      AND notice_learner_recipient_is_current(recipient.id,actor)
  ) ELSE notification_is_currently_visible_before_learner_notices(notification_id,actor) END
$$;

REVOKE ALL ON FUNCTION notice_learner_recipient_is_current(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION notification_is_currently_visible(uuid,uuid) FROM PUBLIC;
DO $$
DECLARE runtime_owner text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='school_notice_recipients'::regclass;
  EXECUTE format('ALTER FUNCTION notice_learner_recipient_is_current(uuid,uuid) OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER FUNCTION notification_is_currently_visible(uuid,uuid) OWNER TO %I',runtime_owner);
END $$;
