-- Feedback can describe the teaching of an institution person without
-- creating an account, appointment, entitlement or responder permission.
ALTER TABLE teacher_feedback_campaigns
  ADD COLUMN teacher_person_id uuid,
  ALTER COLUMN teacher_user_id DROP NOT NULL,
  ADD CONSTRAINT teacher_feedback_has_subject
    CHECK (teacher_user_id IS NOT NULL OR teacher_person_id IS NOT NULL),
  ADD CONSTRAINT teacher_feedback_person_school_fk
    FOREIGN KEY (school_id,teacher_person_id) REFERENCES school_people(school_id,id) ON DELETE RESTRICT;

CREATE FUNCTION teacher_feedback_actor_is_subject(tenant uuid, subject_person uuid, subject_user uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT coalesce(subject_user=actor,false)
    OR (subject_person IS NOT NULL AND campus_model_account_person_is_active(tenant,actor,subject_person,now()))
$$;

REVOKE ALL ON FUNCTION teacher_feedback_actor_is_subject(uuid,uuid,uuid,uuid) FROM PUBLIC;
DO $$
DECLARE
  definition text;
  previous_predicate constant text := 'campaign.teacher_user_id<>membership.user_id';
  predicate constant text := 'NOT teacher_feedback_actor_is_subject(campaign.school_id,campaign.teacher_person_id,campaign.teacher_user_id,membership.user_id)';
  runtime_owner text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='teacher_feedback_campaigns'::regclass;
  EXECUTE format('ALTER FUNCTION teacher_feedback_actor_is_subject(uuid,uuid,uuid,uuid) OWNER TO %I',runtime_owner);
  SELECT pg_get_functiondef('event_user_is_authorized_before_notice_scope(uuid,text,jsonb,uuid)'::regprocedure) INTO STRICT definition;
  IF (length(definition)-length(replace(definition,previous_predicate,'')))/length(previous_predicate)<>2 THEN
    RAISE EXCEPTION 'The existing feedback event authorization has changed';
  END IF;
  EXECUTE replace(definition,previous_predicate,predicate);
END $$;
