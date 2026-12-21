-- Accepted event content and retry/claim bookkeeping are independent.
-- Existing owner guards validate a new event against its exact canonical
-- source. They must not re-run that insertion check when the publisher claims
-- a retained event whose owning aggregate has subsequently advanced.
DO $migration$
DECLARE
  guard_name text;
  definition text;
  replacement text := $guard$BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.sequence,NEW.school_id,NEW.event_type,NEW.aggregate_type,NEW.aggregate_id,
      NEW.payload,NEW.audience_user_ids,NEW.notification_user_ids,NEW.notification_payload,NEW.idempotency_key,NEW.created_at)
    IS NOT DISTINCT FROM ROW(OLD.id,OLD.sequence,OLD.school_id,OLD.event_type,OLD.aggregate_type,OLD.aggregate_id,
      OLD.payload,OLD.audience_user_ids,OLD.notification_user_ids,OLD.notification_payload,OLD.idempotency_key,OLD.created_at)
  THEN RETURN NEW; END IF;
$guard$;
BEGIN
  FOREACH guard_name IN ARRAY ARRAY[
    'accommodation_event_guard()', 'validate_learning_event_source()', 'campus_asset_event_guard()',
    'campus_date_event_guard()', 'campus_scene_event_guard()', 'dining_event_guard()', 'facilities_event_guard()',
    'fee_charge_batch_event_guard()', 'fee_correction_event_guard()', 'gate_visit_event_guard()',
    'gate_visit_sharing_event_guard()', 'validate_participation_event_source()', 'validate_resource_loan_refresh()',
    'validate_teaching_session_refresh()'
  ] LOOP
    SELECT pg_get_functiondef(guard_name::regprocedure) INTO STRICT definition;
    IF definition !~* '\mBEGIN\M' THEN RAISE EXCEPTION 'Outbox owner guard % has no trigger body', guard_name; END IF;
    EXECUTE regexp_replace(definition, '\mBEGIN\M', replacement, 'i');
  END LOOP;
END $migration$;

-- All source envelopes are retained facts. Keep semantic edits rejected even
-- where an older owner guard accepted changes that still matched its source.
CREATE FUNCTION protect_event_outbox_envelope() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF ROW(NEW.id,NEW.sequence,NEW.school_id,NEW.event_type,NEW.aggregate_type,NEW.aggregate_id,NEW.payload,
    NEW.audience_user_ids,NEW.notification_user_ids,NEW.notification_payload,NEW.idempotency_key,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.sequence,OLD.school_id,OLD.event_type,OLD.aggregate_type,OLD.aggregate_id,OLD.payload,
    OLD.audience_user_ids,OLD.notification_user_ids,OLD.notification_payload,OLD.idempotency_key,OLD.created_at) THEN
    RAISE EXCEPTION 'Accepted event source envelopes are immutable; publish a new authoritative event' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zz_event_outbox_immutable_source BEFORE UPDATE ON event_outbox FOR EACH ROW EXECUTE FUNCTION protect_event_outbox_envelope();
REVOKE ALL ON FUNCTION protect_event_outbox_envelope() FROM PUBLIC;

-- A retained source can become ineligible for delivery (e.g. a repair has
-- already been accepted). Preserve the fact and explicitly settle the pending
-- delivery without allocating a delivery cursor or reporting a transport error.
ALTER TABLE event_outbox ADD COLUMN suppressed_at timestamptz, ADD COLUMN suppression_reason text;
ALTER TABLE event_outbox ADD CONSTRAINT event_outbox_suppression_consistency CHECK (
  (suppressed_at IS NULL AND suppression_reason IS NULL) OR
  (suppressed_at IS NOT NULL AND suppression_reason='source_unavailable' AND published_at IS NULL AND dead_lettered_at IS NULL AND delivery_sequence IS NULL)
);
DROP INDEX event_outbox_deliverable_idx;
CREATE INDEX event_outbox_deliverable_idx ON event_outbox(available_at,created_at,id)
  WHERE published_at IS NULL AND dead_lettered_at IS NULL AND suppressed_at IS NULL;
CREATE INDEX event_outbox_suppressed_idx ON event_outbox(suppressed_at) WHERE suppressed_at IS NOT NULL;
