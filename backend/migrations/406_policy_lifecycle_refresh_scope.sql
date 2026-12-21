-- Policy lifecycle changes are source-scoped. An administrator may see the
-- register and audit independently of the version's acknowledgement audience.
-- A retired-version refresh goes to the former audience without disclosing
-- the replacement version or its new audience.
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_policy_lifecycle;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
    SELECT CASE WHEN event_name IN ('governance.policy.draft_saved','governance.policy.submitted','governance.policy.rejected',
      'governance.policy.published','governance.policy.acknowledged','governance.policy.retired') THEN EXISTS (
      SELECT 1 FROM institution_policy_versions version
      JOIN school_memberships membership ON membership.school_id=version.school_id AND membership.user_id=candidate_user_id AND membership.is_active
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE version.school_id=event_school_id AND version.id::text=event_payload->>'version_id'
        AND CASE WHEN event_name IN ('governance.policy.draft_saved','governance.policy.submitted','governance.policy.rejected')
          THEN membership.role='admin'
          ELSE (membership.role='admin' OR membership.role=ANY(version.audience_roles) AND (membership.role<>'member' OR membership.access_scope='campus'))
            AND CASE WHEN event_name='governance.policy.retired' THEN version.status='retired'
            ELSE version.status='published' AND (event_name='governance.policy.published' OR membership.role='admin' OR EXISTS (
              SELECT 1 FROM institution_policy_acknowledgements acknowledgement
              WHERE acknowledgement.school_id=version.school_id AND acknowledgement.policy_version_id=version.id AND acknowledgement.user_id=candidate_user_id
            )) END END
    ) ELSE event_user_is_authorized_before_policy_lifecycle(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
END $$;

DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $policy$
    SELECT CASE WHEN event_name IN ('governance.policy.draft_saved','governance.policy.submitted','governance.policy.rejected',
      'governance.policy.published','governance.policy.acknowledged','governance.policy.retired') THEN EXISTS (
      SELECT 1 FROM institution_policy_versions version WHERE version.school_id=institution AND version.id::text=event_payload->>'version_id'
        AND (aggregate_kind='institution_policy_version' AND version.id=aggregate OR
          event_name='governance.policy.draft_saved' AND aggregate_kind='policy_family' AND version.family_id=aggregate)
        AND CASE WHEN jsonb_typeof(event_payload->'revision')='number' THEN (event_payload->>'revision')::numeric BETWEEN 1 AND version.revision ELSE false END
        AND (event_name<>'governance.policy.retired' OR version.status='retired' AND version.retired_at IS NOT NULL)
    ) ELSE (%s) END
    $policy$
  $definition$,previous_body);
END $$;
