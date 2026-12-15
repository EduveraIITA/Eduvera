ALTER TABLE facilities_intake_rules
  ADD COLUMN urgent_acceptance_reminder_minutes integer CHECK (urgent_acceptance_reminder_minutes BETWEEN 5 AND 1440),
  ADD COLUMN urgent_acceptance_escalation_minutes integer CHECK (urgent_acceptance_escalation_minutes BETWEEN 5 AND 1440),
  ADD CONSTRAINT facilities_urgent_acceptance_order CHECK (
    urgent_acceptance_reminder_minutes IS NULL OR urgent_acceptance_escalation_minutes IS NULL
    OR urgent_acceptance_escalation_minutes > urgent_acceptance_reminder_minutes
  );

CREATE TABLE facilities_urgent_acceptance_notices (
  school_id uuid NOT NULL,
  repair_id uuid NOT NULL,
  routing_revision integer NOT NULL,
  notice_kind text NOT NULL CHECK (notice_kind IN ('reminder', 'escalation')),
  recipient_user_id uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (school_id, repair_id, routing_revision, notice_kind),
  FOREIGN KEY (repair_id, school_id, routing_revision)
    REFERENCES facilities_repair_receipts(repair_id, school_id, revision)
);

ALTER TABLE facilities_urgent_acceptance_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON facilities_urgent_acceptance_notices FROM PUBLIC;
CREATE INDEX facilities_urgent_reported_repairs_idx ON facilities_repairs(school_id, id)
  WHERE urgent AND state='reported';

-- Photos do not reset acceptance timers or generate another reminder.
-- The route start advances only when handling responsibility changes.
CREATE FUNCTION facilities_urgent_routing_revision(tenant uuid, repair uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT receipt.revision FROM facilities_repair_receipts receipt
  WHERE receipt.school_id=tenant AND receipt.repair_id=repair AND receipt.state='reported'
    AND (receipt.action IN ('reported','reopened','external_ended')
      OR receipt.action='assigned' AND (receipt.previous_handler_person_id IS NOT NULL
        OR receipt.previous_coordinator_person_id IS NOT NULL))
  ORDER BY receipt.revision DESC LIMIT 1
$$;

CREATE FUNCTION facilities_urgent_notice_actor_valid(tenant uuid, payload jsonb, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS (
    SELECT 1 FROM facilities_urgent_acceptance_notices notice
    JOIN facilities_repairs repair ON repair.school_id=notice.school_id AND repair.id=notice.repair_id
    WHERE notice.school_id=tenant AND notice.repair_id::text=payload->>'repair_id'
      AND notice.routing_revision::text=payload->>'routing_revision' AND notice.notice_kind=payload->>'notice_kind'
      AND notice.recipient_user_id=actor
      AND repair.urgent AND repair.state='reported'
      AND NOT EXISTS (SELECT 1 FROM facilities_external_assignments external
        WHERE external.school_id=repair.school_id AND external.id=repair.external_assignment_id AND external.status='granted')
      AND notice.routing_revision=facilities_urgent_routing_revision(tenant,repair.id)
      AND NOT campus_membership_is_work_only(tenant,actor)
      AND (notice.notice_kind='escalation' AND repair.handler_person_id<>repair.coordinator_person_id
        OR notice.notice_kind='reminder' AND facilities_repair_coordination_available(tenant,repair.id))
      AND campus_model_account_person_is_active(tenant,actor,
        CASE WHEN notice.notice_kind='reminder' THEN repair.handler_person_id ELSE repair.coordinator_person_id END,now())
  )
$$;

ALTER FUNCTION notification_event_is_currently_visible(uuid,uuid) RENAME TO notification_event_visibility_before_repair_follow_up;
CREATE FUNCTION notification_event_is_currently_visible(notification_event uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT COALESCE((SELECT CASE WHEN event.event_type='repair_acceptance.follow_up'
    THEN facilities_urgent_notice_actor_valid(event.school_id,event.payload,actor)
    ELSE notification_event_visibility_before_repair_follow_up(notification_event,actor) END
  FROM event_outbox event WHERE event.id=notification_event),false)
$$;

DO $$ DECLARE previous_body text; runtime_owner text; signature text; BEGIN
  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_user_is_authorized(uuid,text,jsonb,uuid)'::regprocedure;
  previous_body:=regexp_replace(btrim(previous_body),';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $repair_follow_up$
    SELECT CASE WHEN event_name='repair_acceptance.follow_up'
      THEN facilities_urgent_notice_actor_valid(event_school_id,event_payload,candidate_user_id)
      ELSE (%s) END
    $repair_follow_up$
  $definition$, previous_body);

  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body:=regexp_replace(btrim(previous_body),';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $repair_follow_up$
    SELECT CASE WHEN event_name='repair_acceptance.follow_up' OR aggregate_kind='facility_urgent_follow_up'
      THEN event_name='repair_acceptance.follow_up' AND aggregate_kind='facility_urgent_follow_up'
        AND aggregate::text=event_payload->>'repair_id'
        AND EXISTS (SELECT 1 FROM facilities_urgent_acceptance_notices notice
          WHERE notice.school_id=institution AND notice.repair_id=aggregate
            AND notice.routing_revision::text=event_payload->>'routing_revision'
            AND notice.notice_kind=event_payload->>'notice_kind'
            AND facilities_urgent_notice_actor_valid(institution,event_payload,notice.recipient_user_id))
      ELSE (%s) END
    $repair_follow_up$
  $definition$, previous_body);

  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='notifications'::regclass;
  EXECUTE format('ALTER TABLE facilities_urgent_acceptance_notices OWNER TO %I',runtime_owner);
  FOREACH signature IN ARRAY ARRAY[
    'facilities_urgent_routing_revision(uuid,uuid)',
    'facilities_urgent_notice_actor_valid(uuid,jsonb,uuid)',
    'notification_event_is_currently_visible(uuid,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I',signature,runtime_owner);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON facilities_urgent_acceptance_notices FROM anon; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON facilities_urgent_acceptance_notices FROM authenticated; END IF;
END $$;
