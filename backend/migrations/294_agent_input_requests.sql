CREATE TABLE agent_input_requests (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL UNIQUE REFERENCES agent_runs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','answered','dismissed')),
  request jsonb NOT NULL,
  known_args jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  response_key uuid,
  response_hash text CHECK (response_hash ~ '^[a-f0-9]{64}$'),
  continuation_run_id uuid UNIQUE REFERENCES agent_runs(id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (jsonb_typeof(request) = 'object' AND request->>'input_id' IS NOT DISTINCT FROM id::text
    AND request->>'run_id' IS NOT DISTINCT FROM run_id::text),
  CHECK (jsonb_typeof(known_args) = 'object' AND expires_at > created_at),
  CHECK (run_id <> continuation_run_id),
  CHECK (
    (status = 'answered' AND response_key IS NOT NULL AND response_hash IS NOT NULL AND continuation_run_id IS NOT NULL)
    OR (status <> 'answered' AND response_key IS NULL AND response_hash IS NULL AND continuation_run_id IS NULL)
  )
);

COMMENT ON TABLE agent_input_requests IS
  'Private Assistant conversation input checkpoints. A submitted answer can start one continuation under current policy. This table contains no approvals.';

DO $$
DECLARE application_owner text; browser_role text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO STRICT application_owner FROM pg_class WHERE oid='public.agent_runs'::regclass;
  ALTER TABLE public.agent_input_requests ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.agent_input_requests FROM PUBLIC;
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.agent_input_requests FROM %I', browser_role);
    END IF;
  END LOOP;
  EXECUTE format('ALTER TABLE public.agent_input_requests OWNER TO %I', application_owner);
END $$;
