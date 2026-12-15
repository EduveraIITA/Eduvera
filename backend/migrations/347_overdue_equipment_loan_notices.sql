CREATE TABLE resource_loan_due_notices (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL,
  loan_id uuid NOT NULL,
  due_revision integer NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL,
  UNIQUE (school_id,loan_id,due_revision,recipient_user_id),
  FOREIGN KEY (school_id,loan_id,due_revision) REFERENCES resource_loan_receipts(school_id,loan_id,revision)
);

CREATE TRIGGER resource_loan_due_notice_immutable BEFORE UPDATE OR DELETE ON resource_loan_due_notices
  FOR EACH ROW EXECUTE FUNCTION protect_resource_loan_history();
ALTER TABLE resource_loan_due_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON resource_loan_due_notices FROM PUBLIC;
CREATE INDEX resource_loan_due_scan ON resource_loans(due_at,school_id,id);
CREATE INDEX resource_loan_due_receipt_idx ON resource_loan_receipts(school_id,loan_id,revision DESC)
  WHERE action IN ('issued','due_changed');

CREATE FUNCTION resource_loan_due_basis(tenant uuid, loan uuid, at_time timestamptz)
RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT receipt.revision FROM resource_loan_receipts receipt
  JOIN resource_loans source ON source.school_id=receipt.school_id AND source.id=receipt.loan_id
  WHERE source.school_id=tenant AND source.id=loan AND source.due_at<at_time AND receipt.action IN ('issued','due_changed')
    AND EXISTS(SELECT FROM resource_loan_balances part WHERE part.school_id=tenant AND part.loan_id=loan AND part.outstanding_quantity>0)
  ORDER BY receipt.revision DESC LIMIT 1
$$;

CREATE FUNCTION resource_loan_due_recipients(tenant uuid, loan uuid, at_time timestamptz)
RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT DISTINCT endpoint.user_id FROM resource_loans source
  JOIN campus_model_agents agent ON agent.school_id=source.school_id
    AND agent.person_id IN (source.borrower_person_id,source.custodian_person_id)
  JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id=agent.school_id AND endpoint.agent_id=agent.id
    AND endpoint.endpoint_kind='account'
  WHERE source.school_id=tenant AND source.id=loan
    AND campus_model_account_person_is_active(tenant,endpoint.user_id,agent.person_id,at_time)
    AND (agent.person_id=source.borrower_person_id OR institution_resource_actor_can_manage(tenant,endpoint.user_id))
$$;

CREATE FUNCTION resource_loan_due_notice_matches(tenant uuid, payload jsonb, actor uuid, at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS(SELECT FROM resource_loan_due_notices notice
    WHERE notice.school_id=tenant AND (actor IS NULL OR notice.recipient_user_id=actor)
      AND payload=jsonb_build_object('notice_id',notice.id,'loan_id',notice.loan_id,'due_revision',notice.due_revision,'refresh',jsonb_build_array('attention'))
      AND (actor IS NULL OR (notice.due_revision=resource_loan_due_basis(tenant,notice.loan_id,at_time)
        AND EXISTS(SELECT FROM resource_loan_due_recipients(tenant,notice.loan_id,at_time) recipient WHERE recipient.user_id=actor))))
$$;

CREATE FUNCTION guard_resource_loan_due_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.due_revision IS DISTINCT FROM resource_loan_due_basis(NEW.school_id,NEW.loan_id,NEW.recorded_at)
    OR NOT EXISTS(SELECT FROM resource_loan_due_recipients(NEW.school_id,NEW.loan_id,NEW.recorded_at) recipient
      WHERE recipient.user_id=NEW.recipient_user_id) THEN
    RAISE EXCEPTION 'An overdue notice requires the current loan deadline and exact recipient' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER resource_loan_due_notice_source BEFORE INSERT ON resource_loan_due_notices
  FOR EACH ROW EXECUTE FUNCTION guard_resource_loan_due_notice();

ALTER FUNCTION notification_event_is_currently_visible(uuid,uuid) RENAME TO notification_event_visibility_before_loan_due;
CREATE FUNCTION notification_event_is_currently_visible(notification_event uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT coalesce((SELECT CASE WHEN event.event_type='resource_loan_due.overdue'
    THEN event.aggregate_type='resource_loan_due' AND event.aggregate_id::text=event.payload->>'loan_id'
      AND actor=ANY(event.audience_user_ids) AND resource_loan_due_notice_matches(event.school_id,event.payload,actor,now())
    ELSE notification_event_visibility_before_loan_due(notification_event,actor) END
  FROM event_outbox event WHERE event.id=notification_event),false)
$$;

DO $$ DECLARE previous_body text; owner_name text; signature text; BEGIN
  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_user_is_authorized(uuid,text,jsonb,uuid)'::regprocedure;
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $resource_loan_due$
    SELECT CASE WHEN event_name='resource_loan_due.overdue'
      THEN resource_loan_due_notice_matches(event_school_id,event_payload,candidate_user_id,now()) ELSE (%s) END
    $resource_loan_due$ $definition$, regexp_replace(btrim(previous_body),';\s*$',''));
  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $resource_loan_due$
    SELECT CASE WHEN event_name='resource_loan_due.overdue' OR aggregate_kind='resource_loan_due'
      THEN event_name='resource_loan_due.overdue' AND aggregate_kind='resource_loan_due' AND aggregate::text=event_payload->>'loan_id'
        AND resource_loan_due_notice_matches(institution,event_payload,NULL,now()) ELSE (%s) END
    $resource_loan_due$ $definition$, regexp_replace(btrim(previous_body),';\s*$',''));

  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='notifications'::regclass;
  EXECUTE format('ALTER TABLE resource_loan_due_notices OWNER TO %I',owner_name);
  FOREACH signature IN ARRAY ARRAY['resource_loan_due_basis(uuid,uuid,timestamptz)','resource_loan_due_recipients(uuid,uuid,timestamptz)',
    'resource_loan_due_notice_matches(uuid,jsonb,uuid,timestamptz)','notification_event_is_currently_visible(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I',signature,owner_name);
  END LOOP;
END $$;
