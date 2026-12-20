CREATE TABLE facilities_trade_routes (
 id uuid PRIMARY KEY, school_id uuid NOT NULL REFERENCES schools(id), trade text NOT NULL,
 handler_person_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 UNIQUE(school_id,trade), FOREIGN KEY(school_id,handler_person_id) REFERENCES school_people(school_id,id)
);
CREATE TABLE facilities_preventive_plans (
 id uuid PRIMARY KEY, school_id uuid NOT NULL REFERENCES schools(id), title text NOT NULL, instructions text NOT NULL,
 holding_id uuid, space_id uuid, trade text, interval_days integer NOT NULL CHECK(interval_days BETWEEN 1 AND 730),
 next_due_on date NOT NULL, active boolean NOT NULL, revision integer NOT NULL CHECK(revision>0), last_repair_id uuid,
 CHECK(num_nonnulls(holding_id,space_id)=1),
 FOREIGN KEY(school_id,holding_id) REFERENCES campus_resource_holdings(school_id,id),
 FOREIGN KEY(school_id,space_id) REFERENCES campus_spaces(school_id,id),
 FOREIGN KEY(school_id,last_repair_id) REFERENCES facilities_repairs(school_id,id)
);
CREATE TABLE facilities_preventive_runs (
 school_id uuid NOT NULL, plan_id uuid NOT NULL REFERENCES facilities_preventive_plans(id), repair_id uuid NOT NULL,
 due_on date NOT NULL, created_at timestamptz NOT NULL,
 PRIMARY KEY(plan_id,due_on), UNIQUE(school_id,repair_id), FOREIGN KEY(school_id,repair_id) REFERENCES facilities_repairs(school_id,id)
);
CREATE TABLE facilities_repair_cost_records (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, repair_id uuid NOT NULL, description text NOT NULL, quantity integer NOT NULL CHECK(quantity>0),
 amount_minor integer NOT NULL CHECK(amount_minor>=0), currency char(3) NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), reference text NOT NULL,
 recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL,
 FOREIGN KEY(school_id,repair_id) REFERENCES facilities_repairs(school_id,id)
);
CREATE INDEX facilities_cost_repair_idx ON facilities_repair_cost_records(school_id,repair_id,recorded_at DESC,id);
CREATE TRIGGER facilities_cost_record_immutable BEFORE UPDATE OR DELETE ON facilities_repair_cost_records FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
DO $$
DECLARE previous_body text;
BEGIN
 SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
 previous_body := regexp_replace(previous_body,';\s*$','');
 EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $maintenance$
 SELECT CASE WHEN event_name='facility_maintenance.changed' THEN aggregate::text=event_payload->>'id' AND (
   aggregate_kind='facilities_trade_route' AND EXISTS(SELECT 1 FROM facilities_trade_routes x WHERE x.school_id=institution AND x.id=aggregate AND x.revision>=(event_payload->>'revision')::int)
   OR aggregate_kind='facilities_preventive_plan' AND EXISTS(SELECT 1 FROM facilities_preventive_plans x WHERE x.school_id=institution AND x.id=aggregate AND x.revision>=(event_payload->>'revision')::int)
   OR aggregate_kind='facilities_cost_record' AND EXISTS(SELECT 1 FROM facilities_repair_cost_records x WHERE x.school_id=institution AND x.id=aggregate))
 ELSE (%s) END
 $maintenance$
 $definition$,previous_body);
END $$;
ALTER TABLE facilities_repairs ADD COLUMN trade text, ADD COLUMN trade_route_revision int;
