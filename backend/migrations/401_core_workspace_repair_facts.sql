-- One shared, event-maintained Work candidate per repair, rather than a
-- full per-account dashboard. Keep sensitive repair details in the owner.
CREATE TABLE campus_model_workspace_repair_facts (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  realm_id uuid NOT NULL,
  environment_namespace_id text NOT NULL,
  repair_id uuid NOT NULL,
  source_revision integer NOT NULL CHECK(source_revision>0),
  source_event_id uuid,
  title text NOT NULL,
  state text NOT NULL CHECK(state IN ('reported','accepted','in_progress','waiting','awaiting_verification','closed')),
  urgent boolean NOT NULL,
  reporter_person_id uuid NOT NULL,
  recorder_person_id uuid NOT NULL,
  coordinator_person_id uuid NOT NULL,
  handler_person_id uuid NOT NULL,
  verifier_person_id uuid NOT NULL,
  external_assignment_id uuid,
  coordination_receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY(realm_id,environment_namespace_id,repair_id),
  FOREIGN KEY(environment_namespace_id,realm_id) REFERENCES execution_environment_namespaces(namespace_id,realm_id) ON DELETE CASCADE,
  FOREIGN KEY(source_event_id,realm_id,environment_namespace_id) REFERENCES campus_model_events(id,realm_id,environment_namespace_id) ON DELETE RESTRICT,
  FOREIGN KEY(repair_id,school_id) REFERENCES facilities_repairs(id,school_id) ON DELETE RESTRICT
);
CREATE INDEX campus_model_workspace_repair_open_idx ON campus_model_workspace_repair_facts
  (school_id,environment_namespace_id,updated_at,repair_id) WHERE state<>'closed';
ALTER TABLE campus_model_workspace_repair_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON campus_model_workspace_repair_facts FROM PUBLIC;

-- Migration snapshot of existing canonical state. Older source records may
-- predate accepted-event lineage. Never manufacture an event for them.
INSERT INTO campus_model_workspace_repair_facts(school_id,realm_id,environment_namespace_id,repair_id,source_revision,source_event_id,
  title,state,urgent,reporter_person_id,recorder_person_id,coordinator_person_id,handler_person_id,verifier_person_id,external_assignment_id,
  coordination_receipt,created_at,updated_at)
SELECT repair.school_id,realm.id,namespace.namespace_id,repair.id,repair.revision,event.id,
  left(split_part(replace(repair.problem,E'\r\n',E'\n'),E'\n',1),160),repair.state,repair.urgent,repair.reporter_person_id,repair.recorder_person_id,
  repair.coordinator_person_id,repair.handler_person_id,repair.verifier_person_id,repair.external_assignment_id,
  repair.coordination_receipt,repair.created_at,repair.updated_at
FROM facilities_repairs repair
JOIN operational_realms realm ON realm.legacy_school_id=repair.school_id
JOIN execution_environment_namespaces namespace ON namespace.realm_id=realm.id AND namespace.namespace_id='live:'||repair.school_id::text
LEFT JOIN campus_model_events event ON event.school_id=repair.school_id AND event.realm_id=realm.id AND event.environment_namespace_id=namespace.namespace_id
  AND event.id::text=repair.coordination_receipt->>'event_id' AND event.source_domain='facilities' AND event.source_record_id=repair.id::text AND event.source_revision=repair.revision;
