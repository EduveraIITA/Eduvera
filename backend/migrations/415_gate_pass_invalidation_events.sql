-- Pass generation is a neutral identifier, never the bearer token or its hash.
ALTER TABLE gate_visitors ADD COLUMN pass_generation uuid, ADD COLUMN pass_issued_by uuid REFERENCES users(id);
CREATE TABLE gate_pass_invalidation_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id),
  pass_id uuid NOT NULL,
  issued_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(school_id,pass_id)
);
ALTER TABLE gate_pass_invalidation_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_pass_invalidation_receipts FROM PUBLIC;
CREATE FUNCTION gate_pass_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Gate pass invalidation receipts are immutable'; END $$;
CREATE TRIGGER gate_pass_receipt_immutable BEFORE UPDATE OR DELETE ON gate_pass_invalidation_receipts
FOR EACH ROW EXECUTE FUNCTION gate_pass_receipt_immutable();
CREATE FUNCTION publish_gate_pass_invalidation(tenant uuid, generation uuid, issuer uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE receipt uuid;
BEGIN
  IF generation IS NULL OR issuer IS NULL OR COALESCE(current_setting('thatcampus.namespace_id',true),'') LIKE 'scenario:%' THEN RETURN; END IF;
  INSERT INTO gate_pass_invalidation_receipts(school_id,pass_id,issued_by) VALUES(tenant,generation,issuer)
    ON CONFLICT(school_id,pass_id) DO NOTHING RETURNING id INTO receipt;
  IF receipt IS NULL THEN RETURN; END IF;
  INSERT INTO event_outbox(school_id,event_type,aggregate_type,aggregate_id,audience_user_ids,payload,idempotency_key,notification_user_ids,notification_payload)
  VALUES(tenant,'gate.pass.invalidated','gate_pass_invalidation_receipt',receipt,ARRAY[issuer],
    jsonb_build_object('receipt_id',receipt,'pass_id',generation,'refresh',jsonb_build_array('gate','departure')),
    'gate-pass-invalidated:'||receipt::text,'{}'::uuid[],NULL);
END $$;
CREATE FUNCTION gate_pass_invalidated() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF (OLD.used_at IS NULL AND NEW.used_at IS NOT NULL) OR (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) THEN
    PERFORM publish_gate_pass_invalidation(OLD.school_id,OLD.id,OLD.created_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER gate_pass_invalidated AFTER UPDATE OF used_at,revoked_at ON gate_qr_passes
FOR EACH ROW EXECUTE FUNCTION gate_pass_invalidated();
CREATE FUNCTION visitor_pass_invalidated() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF OLD.pass_generation IS DISTINCT FROM NEW.pass_generation OR OLD.token_hash IS DISTINCT FROM NEW.token_hash
      OR NEW.state NOT IN ('approved','inside') THEN
    PERFORM publish_gate_pass_invalidation(OLD.school_id,OLD.pass_generation,OLD.pass_issued_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER visitor_pass_invalidated AFTER UPDATE OF pass_generation,token_hash,state ON gate_visitors
FOR EACH ROW EXECUTE FUNCTION visitor_pass_invalidated();
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_gate_pass;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT CASE WHEN event_name='gate.pass.invalidated' THEN EXISTS(
   SELECT 1 FROM gate_pass_invalidation_receipts r
   JOIN school_memberships m ON m.school_id=r.school_id AND m.user_id=r.issued_by AND m.is_active
   JOIN users u ON u.id=m.user_id AND u.is_active
   WHERE r.school_id=event_school_id AND r.id::text=event_payload->>'receipt_id'
     AND r.pass_id::text=event_payload->>'pass_id' AND r.issued_by=candidate_user_id)
 ELSE event_user_is_authorized_before_gate_pass(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER TABLE gate_pass_invalidation_receipts OWNER TO %I',owner_name);
END $$;
DO $$ DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $gate$
    SELECT CASE WHEN event_name='gate.pass.invalidated' THEN EXISTS(SELECT 1 FROM gate_pass_invalidation_receipts r
      WHERE r.school_id=institution AND r.id=aggregate AND aggregate_kind='gate_pass_invalidation_receipt'
        AND r.id::text=event_payload->>'receipt_id' AND r.pass_id::text=event_payload->>'pass_id') ELSE (%s) END
    $gate$
  $definition$,previous_body);
END $$;
