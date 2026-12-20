-- Native learning audiences use actual offering rosters and canonical people,
-- preserving the existing learner and guardian receipt identities.
ALTER TABLE school_notice_audiences
  ADD COLUMN offering_id uuid,
  ADD FOREIGN KEY(school_id,offering_id) REFERENCES learning_offerings(school_id,id) ON DELETE RESTRICT,
  DROP CONSTRAINT school_notice_audiences_audience_kind_check,
  DROP CONSTRAINT school_notice_audiences_check,
  ADD CONSTRAINT school_notice_audiences_audience_kind_check CHECK (audience_kind IN (
    'school_staff','school_guardians','class_guardians','school_learners','class_learners','school_offering_learners','offering_learners')),
  ADD CONSTRAINT school_notice_audiences_check CHECK (
    (audience_kind IN ('class_guardians','class_learners') AND class_section_id IS NOT NULL AND offering_id IS NULL) OR
    (audience_kind='offering_learners' AND offering_id IS NOT NULL AND class_section_id IS NULL) OR
    (audience_kind IN ('school_staff','school_guardians','school_learners','school_offering_learners') AND class_section_id IS NULL AND offering_id IS NULL));
DROP INDEX school_notice_audience_identity_idx;
CREATE UNIQUE INDEX school_notice_audience_identity_idx ON school_notice_audiences(
  notice_id,audience_kind,COALESCE(class_section_id,offering_id,'00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE school_notice_recipients
  ADD COLUMN person_id uuid,
  ADD FOREIGN KEY(school_id,person_id) REFERENCES school_people(school_id,id) ON DELETE RESTRICT,
  DROP CONSTRAINT school_notice_recipients_recipient_role_check,
  DROP CONSTRAINT school_notice_recipients_check,
  ADD CONSTRAINT school_notice_recipients_recipient_role_check CHECK (recipient_role IN ('guardian','staff','admin','student','person')),
  ADD CONSTRAINT school_notice_recipients_check CHECK (
    (recipient_role='guardian' AND guardian_id IS NOT NULL AND student_id IS NOT NULL AND person_id IS NULL) OR
    (recipient_role='student' AND guardian_id IS NULL AND student_id IS NOT NULL AND person_id IS NULL) OR
    (recipient_role IN ('staff','admin') AND guardian_id IS NULL AND student_id IS NULL AND person_id IS NULL) OR
    (recipient_role='person' AND guardian_id IS NULL AND student_id IS NULL AND person_id IS NOT NULL));
CREATE INDEX school_notice_recipients_person_idx ON school_notice_recipients(school_id,person_id,notice_id) WHERE recipient_role='person';

-- The institution's existing communication permission and a current teaching
-- appointment jointly authorize faculty to manage a course notice.
CREATE FUNCTION notice_staff_can_manage_offering(tenant uuid,actor uuid,action text,offering uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT action IN ('messages.view','messages.send')
    AND (staff_has_resource_permission(tenant,actor,action,'institution',tenant)
      OR EXISTS (SELECT 1 FROM school_access_exceptions exception
        JOIN school_memberships membership ON membership.school_id=tenant AND membership.user_id=actor
          AND membership.role='staff' AND membership.is_active
        WHERE exception.school_id=tenant AND exception.user_id=actor AND exception.permission=action
          AND exception.scope_kind='institution' AND exception.status='active'
          AND campus_permission_date(tenant) BETWEEN exception.valid_from AND exception.valid_until))
    AND EXISTS (
      SELECT 1 FROM learning_offerings source
      JOIN learning_offering_teaching_assignments assignment
        ON assignment.school_id=source.school_id AND assignment.offering_id=source.id
      WHERE source.school_id=tenant AND source.id=offering AND source.state='active'
        AND assignment.can_publish
        AND assignment.starts_on<=campus_permission_date(tenant)
        AND (assignment.ends_on IS NULL OR assignment.ends_on>campus_permission_date(tenant))
        AND campus_model_account_person_is_active(tenant,actor,assignment.person_id,now())
    )
$$;

CREATE OR REPLACE FUNCTION notice_actor_is_current_manager(tenant uuid,notice_id uuid,actor uuid,action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT action IN ('messages.view','messages.send') AND EXISTS (
    SELECT 1 FROM school_notices notice
    JOIN school_memberships membership ON membership.school_id=notice.school_id AND membership.user_id=actor AND membership.is_active
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE notice.school_id=tenant AND notice.id=notice_id AND (
      membership.role='admin' OR (
        membership.role='staff' AND notice.created_by=actor
        AND EXISTS (SELECT 1 FROM school_notice_audiences audience WHERE audience.notice_id=notice.id AND audience.school_id=notice.school_id)
        AND NOT EXISTS (
          SELECT 1 FROM school_notice_audiences audience WHERE audience.notice_id=notice.id AND audience.school_id=notice.school_id
          AND NOT CASE
            WHEN audience.audience_kind IN ('class_guardians','class_learners') THEN staff_has_class_permission(tenant,actor,action,audience.class_section_id)
            WHEN audience.audience_kind='offering_learners' THEN notice_staff_can_manage_offering(tenant,actor,action,audience.offering_id)
            ELSE false END
        )
      )
    )
  )
$$;

CREATE FUNCTION notice_person_recipient_is_current(recipient uuid,actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS (
    SELECT 1 FROM school_notice_recipients row
    WHERE row.id=recipient AND row.recipient_role='person' AND row.user_id=actor
      AND campus_model_account_person_is_active(row.school_id,actor,row.person_id,now())
  )
$$;

ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_person_notices;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT event_user_is_authorized_before_person_notices(event_school_id,event_name,event_payload,candidate_user_id)
    OR (event_name='notice.updated' AND EXISTS (
      SELECT 1 FROM school_notice_recipients recipient
      WHERE recipient.school_id=event_school_id AND recipient.notice_id::text=event_payload->>'notice_id'
        AND (NOT (event_payload ? 'recipient_id') OR recipient.id::text=event_payload->>'recipient_id')
        AND notice_person_recipient_is_current(recipient.id,candidate_user_id)
    ))
$$;

ALTER FUNCTION notification_is_currently_visible(uuid,uuid) RENAME TO notification_is_currently_visible_before_person_notices;
CREATE FUNCTION notification_is_currently_visible(notification_id uuid,actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM notifications notification JOIN school_notice_recipients recipient
      ON recipient.id::text=notification.metadata->>'notice_recipient_id' AND recipient.recipient_role='person'
    WHERE notification.id=notification_id AND notification.recipient_id=actor
  ) THEN EXISTS (
    SELECT 1 FROM notifications notification JOIN school_notice_recipients recipient
      ON recipient.id::text=notification.metadata->>'notice_recipient_id'
    WHERE notification.id=notification_id AND notification.recipient_id=actor
      AND notice_person_recipient_is_current(recipient.id,actor)
  ) ELSE notification_is_currently_visible_before_person_notices(notification_id,actor) END
$$;

REVOKE ALL ON FUNCTION notice_staff_can_manage_offering(uuid,uuid,text,uuid),
  notice_person_recipient_is_current(uuid,uuid),event_user_is_authorized(uuid,text,jsonb,uuid),
  notification_is_currently_visible(uuid,uuid) FROM PUBLIC;
DO $$
DECLARE runtime_owner text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='school_notice_recipients'::regclass;
  EXECUTE format('ALTER FUNCTION notice_staff_can_manage_offering(uuid,uuid,text,uuid) OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER FUNCTION notice_person_recipient_is_current(uuid,uuid) OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',runtime_owner);
  EXECUTE format('ALTER FUNCTION notification_is_currently_visible(uuid,uuid) OWNER TO %I',runtime_owner);
END $$;
