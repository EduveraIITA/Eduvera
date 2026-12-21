-- Provider attempts can settle as pending or failed without changing the
-- invoice. Publish a durable owner receipt when the visible status changes.
CREATE TABLE fee_checkout_status_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  order_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  student_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(school_id,order_id) REFERENCES fee_gateway_orders(school_id,id),
  FOREIGN KEY(school_id,invoice_id) REFERENCES fee_invoices(school_id,id)
);
ALTER TABLE fee_checkout_status_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fee_checkout_status_receipts FROM PUBLIC;
CREATE FUNCTION fee_checkout_status_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Checkout status receipts are immutable'; END $$;
CREATE TRIGGER fee_checkout_status_receipt_immutable BEFORE UPDATE OR DELETE ON fee_checkout_status_receipts
FOR EACH ROW EXECUTE FUNCTION fee_checkout_status_receipt_immutable();
CREATE FUNCTION fee_checkout_status_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE receipt uuid; learner uuid; body jsonb; recipients uuid[];
BEGIN
  IF COALESCE(current_setting('thatcampus.namespace_id',true),'') LIKE 'scenario:%'
     OR NEW.state<>'created' OR (NEW.last_payment_status IS NOT DISTINCT FROM OLD.last_payment_status
        AND NEW.last_attempt_id IS NOT DISTINCT FROM OLD.last_attempt_id) THEN RETURN NEW; END IF;
  SELECT student_id INTO STRICT learner FROM fee_invoices WHERE school_id=NEW.school_id AND id=NEW.invoice_id;
  INSERT INTO fee_checkout_status_receipts(school_id,order_id,invoice_id,student_id)
    VALUES(NEW.school_id,NEW.id,NEW.invoice_id,learner) RETURNING id INTO receipt;
  body:=jsonb_build_object('receipt_id',receipt,'invoice_id',NEW.invoice_id,'student_id',learner,'refresh',jsonb_build_array('fees'));
  SELECT COALESCE(array_agg(DISTINCT m.user_id),'{}'::uuid[]) INTO recipients
    FROM school_memberships m WHERE m.school_id=NEW.school_id AND m.is_active
      AND event_user_is_authorized(NEW.school_id,'fees.updated',body,m.user_id);
  INSERT INTO event_outbox(school_id,event_type,aggregate_type,aggregate_id,audience_user_ids,payload,idempotency_key,notification_user_ids,notification_payload)
  VALUES(NEW.school_id,'fees.checkout.status.changed','fee_checkout_status_receipt',receipt,recipients,body,
    'fee-checkout-status:'||receipt::text,'{}'::uuid[],NULL);
  RETURN NEW;
END $$;
CREATE TRIGGER fee_checkout_status_event AFTER UPDATE OF last_payment_status,last_attempt_id ON fee_gateway_orders
FOR EACH ROW EXECUTE FUNCTION fee_checkout_status_event();
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_fee_checkout_status;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT CASE WHEN event_name='fees.checkout.status.changed' THEN EXISTS(
   SELECT 1 FROM fee_checkout_status_receipts r WHERE r.school_id=event_school_id
     AND r.id::text=event_payload->>'receipt_id' AND r.student_id::text=event_payload->>'student_id'
     AND r.invoice_id::text=event_payload->>'invoice_id'
     AND event_user_is_authorized_before_fee_checkout_status(event_school_id,'fees.updated',event_payload,candidate_user_id))
 ELSE event_user_is_authorized_before_fee_checkout_status(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER TABLE fee_checkout_status_receipts OWNER TO %I',owner_name);
END $$;
DO $$ DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $fee$
    SELECT CASE WHEN event_name='fees.checkout.status.changed' THEN EXISTS(SELECT 1 FROM fee_checkout_status_receipts r
      WHERE r.school_id=institution AND r.id=aggregate AND aggregate_kind='fee_checkout_status_receipt'
        AND r.id::text=event_payload->>'receipt_id' AND r.student_id::text=event_payload->>'student_id'
        AND r.invoice_id::text=event_payload->>'invoice_id') ELSE (%s) END
    $fee$
  $definition$,previous_body);
END $$;
