ALTER FUNCTION notification_event_is_currently_visible(uuid,uuid)
  RENAME TO notification_event_visibility_before_active_work;

CREATE FUNCTION notification_event_is_currently_visible(notification_event uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM event_outbox event WHERE event.id=notification_event
      AND event.event_type='staff.responsibility.active'
  ) THEN EXISTS (
    SELECT 1 FROM event_outbox event
    JOIN staff_responsibility_assignments assignment ON assignment.school_id=event.school_id
      AND assignment.id=event.aggregate_id AND assignment.status='active'
    JOIN staff_responsibility_types work_type ON work_type.school_id=assignment.school_id
      AND work_type.id=assignment.responsibility_type_id AND work_type.is_active
    JOIN staff_profiles profile ON profile.school_id=assignment.school_id
      AND profile.id=assignment.staff_profile_id AND profile.user_id=actor AND profile.status='active'
    JOIN school_memberships membership ON membership.school_id=profile.school_id
      AND membership.user_id=profile.user_id AND membership.role IN ('staff','admin') AND membership.is_active
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE event.id=notification_event AND event.aggregate_type='staff_responsibility'
      AND assignment.revision::text=event.payload->>'revision'
      AND campus_model_account_person_is_active(event.school_id,actor,profile.person_id,now())
  ) ELSE notification_event_visibility_before_active_work(notification_event,actor) END
$$;

REVOKE ALL ON FUNCTION notification_event_is_currently_visible(uuid,uuid) FROM PUBLIC;
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='notifications'::regclass;
  EXECUTE format('ALTER FUNCTION notification_event_is_currently_visible(uuid,uuid) OWNER TO %I',runtime_owner);
END $$;
