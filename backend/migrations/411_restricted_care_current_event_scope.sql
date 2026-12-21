-- Protected care is never a school-wide event. Exact accepted case audit
-- receipts bind the event, and delivery checks the current case assignment.
-- A separate neutral access-change receipt removes the former owner's cached
-- view without exposing the case identifier or protected information.
CREATE FUNCTION restricted_care_event_source_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN event_name='restricted_care.scope.changed' THEN EXISTS(
    SELECT 1 FROM restricted_care_audits audit WHERE audit.school_id=institution AND audit.id=aggregate
      AND aggregate_kind='restricted_care_audit' AND event_payload->>'audit_id'=audit.id::text
      AND audit.action IN ('restricted_care.role.assigned','restricted_care.role.revoked','restricted_care.case.reassigned','restricted_care.case.recovered')
      AND audit.metadata ? 'affected_user_id'
  ) ELSE EXISTS(
    SELECT 1 FROM restricted_care_audits audit WHERE audit.school_id=institution AND audit.case_id=aggregate
      AND aggregate_kind='restricted_care_case' AND event_payload->>'case_id'=aggregate::text
      AND audit.action=event_name AND audit.metadata->>'revision'=event_payload->>'revision'
  ) END
$$;
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_care_scope;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN event_name='restricted_care.scope.changed' THEN EXISTS(
    SELECT 1 FROM restricted_care_audits audit
      JOIN school_memberships membership ON membership.school_id=audit.school_id AND membership.user_id=candidate_user_id AND membership.is_active
      JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE audit.school_id=event_school_id AND audit.id::text=event_payload->>'audit_id'
      AND restricted_care_event_source_valid(event_school_id,event_name,'restricted_care_audit',audit.id,event_payload)
      AND (membership.role='admin' OR (membership.role='staff' AND audit.metadata->>'affected_user_id'=candidate_user_id::text))
  ) WHEN event_name LIKE 'restricted_care.%' THEN EXISTS(
    SELECT 1 FROM restricted_care_case_assignments assignment
      JOIN school_memberships membership ON membership.school_id=assignment.school_id AND membership.user_id=assignment.user_id AND membership.is_active
      JOIN users account ON account.id=assignment.user_id AND account.is_active
    WHERE assignment.school_id=event_school_id AND assignment.case_id::text=event_payload->>'case_id'
      AND assignment.user_id=candidate_user_id AND assignment.revoked_at IS NULL AND membership.role IN('admin','staff')
      AND campus_model_account_person_is_active(event_school_id,candidate_user_id,NULL,now())
      AND restricted_care_event_source_valid(event_school_id,event_name,'restricted_care_case',assignment.case_id,event_payload)
  ) ELSE event_user_is_authorized_before_care_scope(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
END $$;
DO $$ DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $care$
    SELECT CASE WHEN event_name LIKE 'restricted_care.%%' THEN restricted_care_event_source_valid(institution,event_name,aggregate_kind,aggregate,event_payload) ELSE (%s) END
    $care$
  $definition$,previous_body);
END $$;
