-- Shared Work facts from accepted Dining commands. Menu, counts and report
-- contents remain private to the owning records.
CREATE TABLE campus_model_workspace_dining_facts (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  realm_id uuid NOT NULL,
  environment_namespace_id text NOT NULL,
  source_kind text NOT NULL CHECK(source_kind IN ('session','issue')),
  source_id uuid NOT NULL,
  session_id uuid NOT NULL,
  issue_id uuid,
  source_revision integer NOT NULL CHECK(source_revision>0),
  source_event_id uuid,
  state text NOT NULL,
  operations_mode text,
  coordinator_person_id uuid NOT NULL,
  primary_person_id uuid NOT NULL,
  reporter_person_id uuid,
  coordination_receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(realm_id,environment_namespace_id,source_kind,source_id),
  FOREIGN KEY(environment_namespace_id,realm_id) REFERENCES execution_environment_namespaces(namespace_id,realm_id) ON DELETE CASCADE,
  FOREIGN KEY(source_event_id,realm_id,environment_namespace_id) REFERENCES campus_model_events(id,realm_id,environment_namespace_id) ON DELETE RESTRICT,
  FOREIGN KEY(school_id,session_id) REFERENCES dining_sessions(school_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(school_id,issue_id) REFERENCES dining_issues(school_id,id) ON DELETE RESTRICT,
  CHECK((source_kind='session' AND issue_id IS NULL AND source_id=session_id AND reporter_person_id IS NULL
      AND state IN ('draft','published','open','paused','ended','cancelled') AND operations_mode IN ('native','reference'))
    OR (source_kind='issue' AND issue_id IS NOT NULL AND source_id=issue_id AND reporter_person_id IS NOT NULL
      AND state IN ('open','accepted','resolved') AND operations_mode IS NULL))
);
CREATE INDEX campus_model_workspace_dining_open_idx ON campus_model_workspace_dining_facts
  (school_id,environment_namespace_id,source_kind,created_at,source_id)
  WHERE state NOT IN ('ended','cancelled','resolved');
ALTER TABLE campus_model_workspace_dining_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON campus_model_workspace_dining_facts FROM PUBLIC;

WITH sources AS (
  SELECT s.school_id,'session'::text AS source_kind,s.id AS source_id,s.id AS session_id,NULL::uuid AS issue_id,
    s.revision,s.state,s.operations_mode,s.coordinator_person_id,s.operator_person_id AS primary_person_id,
    NULL::uuid AS reporter_person_id,s.coordination_receipt,s.created_at
  FROM dining_sessions s
  UNION ALL
  SELECT i.school_id,'issue',i.id,i.session_id,i.id,i.revision,i.state,NULL::text,i.coordinator_person_id,
    i.handler_person_id,i.reporter_person_id,i.coordination_receipt,i.created_at
  FROM dining_issues i
)
INSERT INTO campus_model_workspace_dining_facts(school_id,realm_id,environment_namespace_id,source_kind,source_id,session_id,issue_id,
  source_revision,source_event_id,state,operations_mode,coordinator_person_id,primary_person_id,reporter_person_id,coordination_receipt,created_at)
SELECT source.school_id,realm.id,namespace.namespace_id,source.source_kind,source.source_id,source.session_id,source.issue_id,source.revision,
  event.id,source.state,source.operations_mode,source.coordinator_person_id,source.primary_person_id,source.reporter_person_id,source.coordination_receipt,source.created_at
FROM sources source
JOIN operational_realms realm ON realm.legacy_school_id=source.school_id
JOIN execution_environment_namespaces namespace ON namespace.realm_id=realm.id AND namespace.namespace_id='live:'||source.school_id::text
LEFT JOIN campus_model_events event ON event.school_id=source.school_id AND event.realm_id=realm.id
  AND event.environment_namespace_id=namespace.namespace_id AND event.id::text=source.coordination_receipt->>'event_id'
  AND event.source_domain='dining' AND event.source_record_id=source.source_id::text AND event.source_revision=source.revision;
