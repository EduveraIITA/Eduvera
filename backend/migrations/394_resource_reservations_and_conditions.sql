CREATE TABLE resource_reservations (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, holding_id uuid NOT NULL, borrower_person_id uuid NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at), purpose text NOT NULL,
 active boolean NOT NULL, revision integer NOT NULL CHECK(revision>0), created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 FOREIGN KEY(holding_id,school_id) REFERENCES campus_resource_holdings(id,school_id) ON DELETE RESTRICT,
 FOREIGN KEY(borrower_person_id,school_id) REFERENCES school_people(id,school_id) ON DELETE RESTRICT
);
CREATE INDEX resource_reservations_period_idx ON resource_reservations(school_id,holding_id,starts_at,ends_at) WHERE active;
CREATE TABLE resource_condition_checks (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, holding_id uuid NOT NULL, condition text NOT NULL CHECK(condition IN('usable','damaged','held')),
 note text NOT NULL, check_order bigint GENERATED ALWAYS AS IDENTITY, observed_at timestamptz NOT NULL, recorded_by uuid NOT NULL REFERENCES users(id),
 FOREIGN KEY(holding_id,school_id) REFERENCES campus_resource_holdings(id,school_id) ON DELETE RESTRICT
);
CREATE INDEX resource_condition_checks_holding_idx ON resource_condition_checks(school_id,holding_id,observed_at DESC,check_order DESC);
CREATE TRIGGER resource_condition_checks_immutable BEFORE UPDATE OR DELETE ON resource_condition_checks FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
DO $$
DECLARE previous_body text;
BEGIN
  SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body := regexp_replace(previous_body,';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $resource$
    SELECT CASE WHEN event_name='resources.reservation.changed'
      THEN aggregate_kind='resource_reservation' AND aggregate::text=event_payload->>'id' AND EXISTS(SELECT 1 FROM resource_reservations r WHERE r.school_id=institution AND r.id=aggregate AND r.revision >= (event_payload->>'revision')::int)
      WHEN event_name='resources.condition.recorded'
      THEN aggregate_kind='resource_condition_check' AND aggregate::text=event_payload->>'id' AND EXISTS(SELECT 1 FROM resource_condition_checks c WHERE c.school_id=institution AND c.id=aggregate)
      ELSE (%s) END
    $resource$
  $definition$,previous_body);
END $$;
CREATE FUNCTION resource_reservation_holding_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF (NEW.state='retired' AND OLD.state<>'retired' OR NEW.resource_type_id<>OLD.resource_type_id OR NEW.asset_tag IS DISTINCT FROM OLD.asset_tag)
    AND EXISTS(SELECT 1 FROM resource_reservations r WHERE r.school_id=OLD.school_id AND r.holding_id=OLD.id AND r.active AND r.ends_at>now())
 THEN RAISE EXCEPTION 'Cancel current resource reservations before retiring or changing the identity of this copy' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER resource_reservation_holding_guard BEFORE UPDATE ON campus_resource_holdings FOR EACH ROW EXECUTE FUNCTION resource_reservation_holding_guard();
