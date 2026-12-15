CREATE TABLE residential_outing_return_notices (
  school_id uuid NOT NULL,
  outing_id uuid NOT NULL,
  outing_revision integer NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES users(id),
  recipient_kind text NOT NULL CHECK(recipient_kind IN ('coordinator','guardian')),
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (school_id,outing_id,outing_revision,recipient_kind,recipient_user_id),
  FOREIGN KEY (school_id,outing_id,outing_revision)
    REFERENCES residential_outing_receipts (school_id,outing_id,revision)
);

ALTER TABLE residential_outings ENABLE ROW LEVEL SECURITY;
ALTER TABLE residential_outing_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE residential_outing_return_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON residential_outings,residential_outing_receipts,residential_outing_return_notices FROM PUBLIC;

CREATE FUNCTION residential_outing_return_recipients(tenant uuid, outing uuid, at_time timestamptz)
RETURNS TABLE(user_id uuid, recipient_kind text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  WITH current_outing AS (
    SELECT o.student_id,o.guardian_user_id,stay.coordinator_person_id
    FROM residential_outings o
    JOIN accommodation_stays stay ON stay.school_id=o.school_id AND stay.id=o.stay_id
    WHERE o.school_id=tenant AND o.id=outing AND o.state='away' AND o.return_by<at_time
  )
  SELECT DISTINCT endpoint.user_id,'coordinator'::text
  FROM current_outing o
  JOIN campus_model_agents agent ON agent.school_id=tenant AND agent.person_id=o.coordinator_person_id
  JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id=tenant AND endpoint.agent_id=agent.id
    AND endpoint.endpoint_kind='account'
  WHERE campus_model_account_person_is_active(tenant,endpoint.user_id,o.coordinator_person_id,at_time)
    AND accommodation_actor_can_manage(tenant,endpoint.user_id)
    AND NOT campus_membership_is_work_only(tenant,endpoint.user_id)
  UNION ALL
  SELECT DISTINCT parent.user_id,'guardian'::text
  FROM current_outing o
  JOIN guardian_relationships relationship ON relationship.school_id=tenant AND relationship.student_id=o.student_id
  JOIN parents parent ON parent.id=relationship.guardian_id AND parent.user_id=o.guardian_user_id
  JOIN users account ON account.id=parent.user_id AND account.is_active
  JOIN school_memberships member ON member.user_id=parent.user_id AND member.school_id=tenant
    AND member.role='guardian' AND member.is_active
$$;

CREATE FUNCTION residential_outing_return_actor_valid(tenant uuid, payload jsonb, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS (
    SELECT 1 FROM residential_outing_return_notices notice
    JOIN residential_outings outing ON outing.school_id=notice.school_id AND outing.id=notice.outing_id
      AND outing.revision=notice.outing_revision
    CROSS JOIN LATERAL residential_outing_return_recipients(notice.school_id,notice.outing_id,now()) recipient
    WHERE notice.school_id=tenant AND notice.outing_id::text=payload->>'outing_id'
      AND notice.outing_revision::text=payload->>'outing_revision' AND notice.recipient_kind=payload->>'recipient_kind'
      AND notice.recipient_user_id=actor AND recipient.user_id=actor AND recipient.recipient_kind=notice.recipient_kind
  )
$$;

ALTER FUNCTION notification_event_is_currently_visible(uuid,uuid) RENAME TO notification_event_visibility_before_outing_return;
CREATE FUNCTION notification_event_is_currently_visible(notification_event uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT COALESCE((SELECT CASE WHEN event.event_type='residential_outing.return_overdue'
    THEN event.aggregate_type='residential_outing_return' AND event.aggregate_id::text=event.payload->>'outing_id'
      AND actor=ANY(event.audience_user_ids) AND residential_outing_return_actor_valid(event.school_id,event.payload,actor)
    ELSE notification_event_visibility_before_outing_return(notification_event,actor) END
  FROM event_outbox event WHERE event.id=notification_event),false)
$$;

DO $$ DECLARE previous_body text; runtime_owner text; signature text; BEGIN
  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_user_is_authorized(uuid,text,jsonb,uuid)'::regprocedure;
  previous_body:=regexp_replace(btrim(previous_body),';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $outing_return$
    SELECT CASE WHEN event_name='residential_outing.return_overdue'
      THEN residential_outing_return_actor_valid(event_school_id,event_payload,candidate_user_id)
      ELSE (%s) END
    $outing_return$
  $definition$, previous_body);

  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body:=regexp_replace(btrim(previous_body),';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $outing_return$
    SELECT CASE WHEN event_name='residential_outing.return_overdue' OR aggregate_kind='residential_outing_return'
      THEN event_name='residential_outing.return_overdue' AND aggregate_kind='residential_outing_return'
        AND aggregate::text=event_payload->>'outing_id'
        AND EXISTS (SELECT 1 FROM residential_outing_return_notices notice
          WHERE notice.school_id=institution AND notice.outing_id=aggregate
            AND notice.outing_revision::text=event_payload->>'outing_revision'
            AND notice.recipient_kind=event_payload->>'recipient_kind'
            AND residential_outing_return_actor_valid(institution,event_payload,notice.recipient_user_id))
      ELSE (%s) END
    $outing_return$
  $definition$, previous_body);

  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='notifications'::regclass;
  EXECUTE format('ALTER TABLE residential_outing_return_notices OWNER TO %I',runtime_owner);
  FOREACH signature IN ARRAY ARRAY[
    'residential_outing_return_recipients(uuid,uuid,timestamptz)',
    'residential_outing_return_actor_valid(uuid,jsonb,uuid)',
    'notification_event_is_currently_visible(uuid,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I',signature,runtime_owner);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON residential_outings,residential_outing_receipts,residential_outing_return_notices FROM anon;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON residential_outings,residential_outing_receipts,residential_outing_return_notices FROM authenticated;
  END IF;
END $$;
