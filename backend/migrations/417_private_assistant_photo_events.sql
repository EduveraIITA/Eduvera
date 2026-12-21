-- Neutral owner hints for private assistant lifecycle and photo setup state.
-- No prompt, response, image, biometric result or provider identifier is sent.
CREATE TABLE private_owner_change_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id),
  kind text NOT NULL CHECK(kind IN ('assistant','photo-attendance','account-preference')),
  owner_id uuid REFERENCES users(id),
  class_section_id uuid,
  service_date date,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((kind='photo-attendance' AND class_section_id IS NOT NULL AND service_date IS NOT NULL)
    OR (kind IN ('assistant','account-preference') AND owner_id IS NOT NULL AND class_section_id IS NULL AND service_date IS NULL))
);
ALTER TABLE private_owner_change_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private_owner_change_receipts FROM PUBLIC;
CREATE FUNCTION private_owner_change_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Private owner change receipts are immutable'; END $$;
CREATE TRIGGER private_owner_change_immutable BEFORE UPDATE OR DELETE ON private_owner_change_receipts
FOR EACH ROW EXECUTE FUNCTION private_owner_change_immutable();
CREATE FUNCTION private_owner_change_recipient(tenant uuid,receipt_key uuid,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM private_owner_change_receipts r
   JOIN school_memberships m ON m.school_id=r.school_id AND m.user_id=actor AND m.is_active
   JOIN users u ON u.id=m.user_id AND u.is_active
   WHERE r.school_id=tenant AND r.id=receipt_key AND
     (r.kind IN ('assistant','account-preference') AND r.owner_id=actor
      OR r.kind='photo-attendance' AND (m.role='admin' OR staff_has_class_permission(tenant,actor,'photo.use',r.class_section_id,r.service_date))))
$$;
CREATE FUNCTION publish_private_owner_change(tenant uuid,category text,owner_key uuid,class_key uuid,day date) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE receipt uuid; recipients uuid[];
BEGIN
  IF tenant IS NULL OR COALESCE(current_setting('thatcampus.namespace_id',true),'') LIKE 'scenario:%' THEN RETURN; END IF;
  INSERT INTO private_owner_change_receipts(school_id,kind,owner_id,class_section_id,service_date)
    VALUES(tenant,category,owner_key,class_key,day) RETURNING id INTO receipt;
  SELECT COALESCE(array_agg(DISTINCT m.user_id),'{}'::uuid[]) INTO recipients
    FROM school_memberships m WHERE m.school_id=tenant AND m.is_active AND private_owner_change_recipient(tenant,receipt,m.user_id);
  INSERT INTO event_outbox(school_id,event_type,aggregate_type,aggregate_id,audience_user_ids,payload,idempotency_key,notification_user_ids,notification_payload)
  VALUES(tenant,'private_owner.'||category||'.changed','private_owner_change_receipt',receipt,recipients,
    jsonb_build_object('receipt_id',receipt,'refresh',jsonb_build_array(category)),
    'private-owner-change:'||receipt::text,'{}'::uuid[],NULL);
END $$;
CREATE FUNCTION assistant_run_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tenant uuid; owner_key uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT school_id,owner_id INTO tenant,owner_key FROM agent_threads WHERE id=NEW.thread_id;
  PERFORM publish_private_owner_change(tenant,'assistant',owner_key,NULL,NULL);
  RETURN NEW;
END $$;
CREATE TRIGGER assistant_run_change_event AFTER INSERT OR UPDATE OF status ON agent_runs
FOR EACH ROW EXECUTE FUNCTION assistant_run_change_event();
CREATE FUNCTION assistant_action_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tenant uuid; owner_key uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT t.school_id,t.owner_id INTO tenant,owner_key FROM agent_runs r JOIN agent_threads t ON t.id=r.thread_id WHERE r.id=NEW.run_id;
  PERFORM publish_private_owner_change(tenant,'assistant',owner_key,NULL,NULL);
  RETURN NEW;
END $$;
CREATE TRIGGER assistant_action_change_event AFTER INSERT OR UPDATE OF status ON agent_actions
FOR EACH ROW EXECUTE FUNCTION assistant_action_change_event();
CREATE FUNCTION account_preference_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tenant uuid;
BEGIN
  IF NEW.pro_features_enabled IS NOT DISTINCT FROM OLD.pro_features_enabled THEN RETURN NEW; END IF;
  FOR tenant IN SELECT DISTINCT school_id FROM school_memberships WHERE user_id=NEW.id AND is_active LOOP
    PERFORM publish_private_owner_change(tenant,'account-preference',NEW.id,NULL,NULL);
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER account_preference_change_event AFTER UPDATE OF pro_features_enabled ON users
FOR EACH ROW EXECUTE FUNCTION account_preference_change_event();
CREATE FUNCTION photo_profile_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE day date;
BEGIN
  IF TG_OP='UPDATE' AND NEW.sample_count IS NOT DISTINCT FROM OLD.sample_count
    AND NEW.model_id IS NOT DISTINCT FROM OLD.model_id AND NEW.revoked_at IS NOT DISTINCT FROM OLD.revoked_at THEN RETURN NEW; END IF;
  SELECT (now() AT TIME ZONE timezone)::date INTO day FROM schools WHERE id=NEW.school_id;
  PERFORM publish_private_owner_change(NEW.school_id,'photo-attendance',NULL,NEW.class_section_id,day);
  RETURN NEW;
END $$;
CREATE TRIGGER photo_profile_change_event AFTER INSERT OR UPDATE OF sample_count,model_id,revoked_at ON photo_attendance_profiles
FOR EACH ROW EXECUTE FUNCTION photo_profile_change_event();
CREATE FUNCTION photo_session_change_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.state IS NOT DISTINCT FROM OLD.state THEN RETURN NEW; END IF;
  PERFORM publish_private_owner_change(NEW.school_id,'photo-attendance',NULL,NEW.class_section_id,NEW.date);
  RETURN NEW;
END $$;
CREATE TRIGGER photo_session_change_event AFTER INSERT OR UPDATE OF state ON photo_attendance_sessions
FOR EACH ROW EXECUTE FUNCTION photo_session_change_event();
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_private_owner_change;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT CASE WHEN event_name LIKE 'private_owner.%' THEN EXISTS(
   SELECT 1 FROM private_owner_change_receipts r WHERE r.school_id=event_school_id
     AND r.id::text=event_payload->>'receipt_id' AND event_name='private_owner.'||r.kind||'.changed'
     AND private_owner_change_recipient(r.school_id,r.id,candidate_user_id))
 ELSE event_user_is_authorized_before_private_owner_change(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER TABLE private_owner_change_receipts OWNER TO %I',owner_name);
END $$;
DO $$ DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $private$
    SELECT CASE WHEN event_name LIKE 'private_owner.%%' THEN EXISTS(SELECT 1 FROM private_owner_change_receipts r
      WHERE r.school_id=institution AND r.id=aggregate AND aggregate_kind='private_owner_change_receipt'
        AND r.id::text=event_payload->>'receipt_id' AND event_name='private_owner.'||r.kind||'.changed') ELSE (%s) END
    $private$
  $definition$,previous_body);
END $$;
