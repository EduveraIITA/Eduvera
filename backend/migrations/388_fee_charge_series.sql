-- Recurring charge instructions are configuration, not a second ledger.
-- Every occurrence posts through the existing reviewed charge batch.
CREATE TABLE fee_charge_series (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK(length(trim(name))>1),
  reference_prefix varchar(50) NOT NULL,
  description varchar(200) NOT NULL,
  amount_paise integer NOT NULL CHECK(amount_paise>0),
  selection jsonb NOT NULL CHECK(jsonb_typeof(selection)='object'),
  cadence text NOT NULL CHECK(cadence IN ('monthly','quarterly','annual')),
  anchor_day integer NOT NULL CHECK(anchor_day BETWEEN 1 AND 31),
  next_due_on date NOT NULL,
  ends_on date,
  status text NOT NULL CHECK(status IN ('active','paused','complete')),
  revision integer NOT NULL CHECK(revision>0),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(school_id,id),
  UNIQUE(school_id,reference_prefix)
);
CREATE TABLE fee_charge_series_runs (
  school_id uuid NOT NULL,
  series_id uuid NOT NULL,
  due_on date NOT NULL,
  batch_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(school_id,series_id,due_on),
  UNIQUE(school_id,batch_id),
  FOREIGN KEY(school_id,series_id) REFERENCES fee_charge_series(school_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(school_id,batch_id) REFERENCES fee_charge_batches(school_id,id) ON DELETE RESTRICT
);
DO $$ DECLARE previous_body text; BEGIN
  SELECT prosrc INTO STRICT previous_body FROM pg_proc WHERE oid='event_source_is_valid(uuid,text,text,uuid,jsonb)'::regprocedure;
  previous_body:=regexp_replace(btrim(previous_body),';\s*$','');
  EXECUTE format($definition$CREATE OR REPLACE FUNCTION event_source_is_valid(institution uuid,event_name text,aggregate_kind text,aggregate uuid,event_payload jsonb)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $series$
    SELECT CASE WHEN event_name='finance.charge_series.changed' OR aggregate_kind='fee_charge_series'
      THEN event_name='finance.charge_series.changed' AND aggregate_kind='fee_charge_series'
        AND aggregate::text=event_payload->>'series_id' AND EXISTS(SELECT 1 FROM fee_charge_series s WHERE s.school_id=institution AND s.id=aggregate AND s.revision >= (event_payload->>'revision')::int)
      ELSE (%s) END
    $series$
  $definition$,previous_body);
END $$;
