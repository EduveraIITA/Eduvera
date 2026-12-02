CREATE TABLE agent_execution_preferences (
  actor_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  read_only boolean NOT NULL,
  revision integer NOT NULL CHECK (revision > 0)
);

CREATE TABLE agent_execution_policies (
  thread_id uuid PRIMARY KEY REFERENCES agent_threads(id) ON DELETE CASCADE,
  context_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  preference_revision integer NOT NULL DEFAULT 0 CHECK (preference_revision >= 0),
  namespace_id text NOT NULL CHECK (namespace_id LIKE 'live:%'),
  mode text NOT NULL DEFAULT 'chat' CHECK (mode IN ('chat','interactive','read_only')),
  client_id uuid NOT NULL,
  session_key text NOT NULL,
  origin text,
  view_session uuid,
  generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  grant_id uuid,
  grant_expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (mode = 'interactive' AND grant_id IS NOT NULL AND grant_expires_at IS NOT NULL AND view_session IS NOT NULL)
    OR (mode <> 'interactive' AND grant_id IS NULL AND grant_expires_at IS NULL)
  )
);

CREATE TABLE agent_execution_policy_transitions (
  thread_id uuid NOT NULL REFERENCES agent_threads(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, request_id),
  UNIQUE (thread_id, revision)
);

CREATE TABLE agent_run_execution_policies (
  run_id uuid PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE agent_execution_policies IS 'Live Assistant control-plane state, serialized with exact effect admission.';
COMMENT ON TABLE agent_run_execution_policies IS 'Original mode, authority scope, and client policy reference for an admitted Assistant run. Does not grant recovery authority.';
