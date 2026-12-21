-- Invitation admission and asynchronous provider delivery are separate owning
-- transitions. Both publish a neutral durable hint from an immutable receipt;
-- neither a delivery code nor the invited address enters the event payload.
CREATE TABLE invitation_state_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),school_id uuid NOT NULL REFERENCES schools(id),
  invitation_id uuid NOT NULL REFERENCES school_invitations(id),
  transition_kind text NOT NULL CHECK(transition_kind IN ('created','resent','accepted','revoked','sending','email_accepted','failed','unknown','cancelled')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE invitation_state_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON invitation_state_receipts FROM PUBLIC;
CREATE FUNCTION invitation_state_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Invitation state receipts are immutable'; END $$;
CREATE TRIGGER invitation_state_receipt_immutable BEFORE UPDATE OR DELETE ON invitation_state_receipts FOR EACH ROW EXECUTE FUNCTION invitation_state_receipt_immutable();
CREATE FUNCTION invitation_state_event_recipient(institution uuid,receipt_id uuid,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM invitation_state_receipts receipt JOIN school_invitations invitation ON invitation.id=receipt.invitation_id AND invitation.school_id=receipt.school_id
    JOIN school_memberships membership ON membership.school_id=receipt.school_id AND membership.user_id=actor AND membership.is_active
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE receipt.school_id=institution AND receipt.id=receipt_id
      AND (membership.role='admin' OR membership.role='staff' AND invitation.role<>'admin' AND invitation.source='school'
        AND (invitation.created_by=actor OR staff_has_resource_permission(institution,actor,'members.invite','institution',institution))))
$$;
CREATE FUNCTION publish_invitation_state_receipt(invitation_key uuid,kind text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tenant uuid; receipt uuid; recipients uuid[];
BEGIN
  -- External delivery is Live-only; an isolated Simulation retains its own
  -- existing provider capture and command event semantics.
  IF COALESCE(current_setting('thatcampus.namespace_id',true),'') LIKE 'scenario:%' THEN RETURN; END IF;
  SELECT school_id INTO tenant FROM school_invitations WHERE id=invitation_key;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO invitation_state_receipts(school_id,invitation_id,transition_kind) VALUES(tenant,invitation_key,kind) RETURNING id INTO receipt;
  SELECT COALESCE(array_agg(DISTINCT member.user_id),'{}'::uuid[]) INTO recipients FROM school_memberships member
    WHERE member.school_id=tenant AND member.is_active AND invitation_state_event_recipient(tenant,receipt,member.user_id);
  INSERT INTO event_outbox(school_id,event_type,aggregate_type,aggregate_id,audience_user_ids,payload,idempotency_key,notification_user_ids,notification_payload)
  VALUES(tenant,'invitation.state.updated','invitation_state_receipt',receipt,recipients,jsonb_build_object('receipt_id',receipt,'refresh',jsonb_build_array('invitations','people','workspace')),
    'invitation-state:'||receipt::text,'{}'::uuid[],NULL);
END $$;
CREATE FUNCTION invitation_lifecycle_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF TG_OP='INSERT' THEN PERFORM publish_invitation_state_receipt(NEW.id,'created');
  ELSIF OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL THEN PERFORM publish_invitation_state_receipt(NEW.id,'accepted');
  ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN PERFORM publish_invitation_state_receipt(NEW.id,'revoked');
  ELSIF NEW.token_hash IS DISTINCT FROM OLD.token_hash THEN PERFORM publish_invitation_state_receipt(NEW.id,'resent'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invitation_lifecycle_events AFTER INSERT OR UPDATE OF accepted_at,revoked_at,token_hash ON school_invitations FOR EACH ROW EXECUTE FUNCTION invitation_lifecycle_event();
CREATE FUNCTION invitation_delivery_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF NEW.delivery_state IS DISTINCT FROM OLD.delivery_state AND EXISTS(SELECT 1 FROM school_invitations invitation WHERE invitation.id=NEW.invitation_id AND invitation.token_hash=NEW.token_hash) THEN
    PERFORM publish_invitation_state_receipt(NEW.invitation_id,NEW.delivery_state);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invitation_delivery_events AFTER UPDATE OF delivery_state ON invitation_email_jobs FOR EACH ROW EXECUTE FUNCTION invitation_delivery_event();
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_invitation_state;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT CASE WHEN event_name='invitation.state.updated' THEN EXISTS(SELECT 1 FROM invitation_state_receipts receipt
   WHERE receipt.school_id=event_school_id AND receipt.id::text=event_payload->>'receipt_id' AND invitation_state_event_recipient(event_school_id,receipt.id,candidate_user_id))
 ELSE event_user_is_authorized_before_invitation_state(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='event_outbox'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER TABLE invitation_state_receipts OWNER TO %I',owner_name);
END $$;
DO $$ DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $invitation$
    SELECT CASE WHEN event_name='invitation.state.updated' THEN EXISTS(SELECT 1 FROM invitation_state_receipts receipt
      WHERE receipt.school_id=institution AND receipt.id=aggregate AND aggregate_kind='invitation_state_receipt' AND receipt.id::text=event_payload->>'receipt_id') ELSE (%s) END
    $invitation$
  $definition$,previous_body);
END $$;
