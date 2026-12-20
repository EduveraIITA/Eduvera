CREATE TABLE dining_session_menus (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, session_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'), recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL,
 UNIQUE(school_id,session_id,revision), FOREIGN KEY(school_id,session_id) REFERENCES dining_sessions(school_id,id) ON DELETE RESTRICT
);
CREATE TABLE dining_meal_plans (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, service_id uuid NOT NULL, name text NOT NULL, group_id uuid,
 meal_label text NOT NULL DEFAULT '', valid_from date NOT NULL, valid_until date CHECK(valid_until IS NULL OR valid_until>=valid_from),
 active boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
 FOREIGN KEY(school_id,service_id) REFERENCES dining_services(school_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(school_id,group_id) REFERENCES participation_groups(school_id,id) ON DELETE RESTRICT
);
CREATE INDEX dining_meal_plans_service_idx ON dining_meal_plans(school_id,service_id) WHERE active;
CREATE TABLE dining_dietary_records (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, service_id uuid NOT NULL, person_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), dietary text NOT NULL, allergens text NOT NULL,
 recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL,
 UNIQUE(school_id,service_id,person_id,revision),
 FOREIGN KEY(school_id,service_id) REFERENCES dining_services(school_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(school_id,person_id) REFERENCES school_people(school_id,id) ON DELETE RESTRICT
);
CREATE TABLE dining_service_attendance (
 id uuid PRIMARY KEY, school_id uuid NOT NULL, session_id uuid NOT NULL, person_id uuid NOT NULL,
 served_at timestamptz NOT NULL, recorded_by uuid NOT NULL REFERENCES users(id), active boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
 UNIQUE(school_id,session_id,person_id), FOREIGN KEY(school_id,session_id) REFERENCES dining_sessions(school_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(school_id,person_id) REFERENCES school_people(school_id,id) ON DELETE RESTRICT
);
CREATE TRIGGER dining_session_menu_immutable BEFORE UPDATE OR DELETE ON dining_session_menus FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
CREATE TRIGGER dining_dietary_record_immutable BEFORE UPDATE OR DELETE ON dining_dietary_records FOR EACH ROW EXECUTE FUNCTION facilities_history_immutable();
DO $$
DECLARE previous_body text;
BEGIN
 SELECT prosrc INTO previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
 previous_body := regexp_replace(previous_body,';\s*$','');
 EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $dining_participation$
 SELECT CASE WHEN event_name='dining_participation.changed' THEN aggregate::text=event_payload->>'id' AND (
   aggregate_kind='dining_session_menu' AND EXISTS(SELECT 1 FROM dining_session_menus x WHERE x.school_id=institution AND x.id=aggregate)
   OR aggregate_kind='dining_meal_plan' AND EXISTS(SELECT 1 FROM dining_meal_plans x WHERE x.school_id=institution AND x.id=aggregate AND x.revision>=(event_payload->>'revision')::int)
   OR aggregate_kind='dining_dietary_record' AND EXISTS(SELECT 1 FROM dining_dietary_records x WHERE x.school_id=institution AND x.id=aggregate)
   OR aggregate_kind='dining_service_attendance' AND EXISTS(SELECT 1 FROM dining_service_attendance x WHERE x.school_id=institution AND x.id=aggregate AND x.revision>=(event_payload->>'revision')::int))
 ELSE (%s) END
 $dining_participation$
 $definition$,previous_body);
END $$;
