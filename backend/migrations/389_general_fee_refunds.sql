-- Ordinary charge refunds retain the existing append-only refund ledger.
ALTER TABLE fee_refunds ALTER COLUMN credit_id DROP NOT NULL, ALTER COLUMN event_id DROP NOT NULL,
  ALTER COLUMN student_id DROP NOT NULL, ADD COLUMN person_id uuid;
ALTER TABLE fee_refunds ADD CONSTRAINT fee_refund_context_check CHECK (
  (credit_id IS NOT NULL AND event_id IS NOT NULL AND student_id IS NOT NULL AND person_id IS NULL)
  OR (credit_id IS NULL AND event_id IS NULL AND ((student_id IS NULL) <> (person_id IS NULL)))
);
ALTER TABLE fee_refunds ADD CONSTRAINT fee_refund_invoice_context_fk FOREIGN KEY(school_id,invoice_id)
  REFERENCES fee_invoices(school_id,id) ON DELETE RESTRICT;
ALTER TABLE fee_refunds ADD CONSTRAINT fee_refund_person_fk FOREIGN KEY(school_id,person_id)
  REFERENCES school_people(school_id,id) ON DELETE RESTRICT;

-- Preserve the established event refund validator verbatim. A second branch
-- applies the same invoice serialization to ordinary corrected obligations.
DROP TRIGGER fee_refunds_validate_before_insert ON fee_refunds;
CREATE TRIGGER fee_refunds_validate_before_insert BEFORE INSERT ON fee_refunds
  FOR EACH ROW WHEN (NEW.event_id IS NOT NULL) EXECUTE FUNCTION validate_fee_refund();
CREATE FUNCTION validate_ordinary_fee_refund() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE adjusted bigint; paid bigint; refunded bigint;
BEGIN
  PERFORM 1 FROM fee_invoices i WHERE i.school_id=NEW.school_id AND i.id=NEW.invoice_id
    AND i.student_id IS NOT DISTINCT FROM NEW.student_id AND i.person_id IS NOT DISTINCT FROM NEW.person_id FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM campus_event_participants e WHERE e.school_id=NEW.school_id AND e.fee_invoice_id=NEW.invoice_id) THEN
    RAISE EXCEPTION 'Refund must use the matching ordinary fee account' USING ERRCODE='23514';
  END IF;
  SELECT greatest(i.amount_paise-coalesce((SELECT sum(c.amount_paise) FROM fee_invoice_credits c WHERE c.school_id=i.school_id AND c.invoice_id=i.id),0),0)
    INTO adjusted FROM fee_effective_invoices i WHERE i.school_id=NEW.school_id AND i.id=NEW.invoice_id;
  SELECT coalesce(sum(p.amount_paise),0) INTO paid FROM fee_effective_payments p WHERE p.school_id=NEW.school_id AND p.invoice_id=NEW.invoice_id;
  SELECT coalesce(sum(r.amount_paise),0) INTO refunded FROM fee_refunds r WHERE r.school_id=NEW.school_id AND r.invoice_id=NEW.invoice_id;
  IF NEW.amount_paise>greatest(paid-refunded-adjusted,0) THEN
    RAISE EXCEPTION 'Refund exceeds recorded excess received funds' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM fee_refunds r WHERE r.school_id=NEW.school_id AND lower(r.reference)=lower(NEW.reference) AND r.method=NEW.method) THEN
    RAISE EXCEPTION 'This refund reference was already recorded' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fee_refunds_validate_ordinary_before_insert BEFORE INSERT ON fee_refunds
  FOR EACH ROW WHEN (NEW.event_id IS NULL) EXECUTE FUNCTION validate_ordinary_fee_refund();

DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $refund$
    SELECT CASE WHEN event_name='finance.refund.recorded'
      THEN aggregate_kind='fee_refund' AND aggregate::text=event_payload->>'refund_id'
        AND EXISTS(SELECT 1 FROM fee_refunds r WHERE r.school_id=institution AND r.id=aggregate AND r.event_id IS NULL)
      ELSE (%s) END
    $refund$
  $definition$,previous_body);
END $$;
