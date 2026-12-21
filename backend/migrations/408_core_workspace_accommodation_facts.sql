-- The accepted stay's minimal shared Work/agenda facts. Private notes, origin,
-- instructions and destination are deliberately excluded. Current participants,
-- campus scope, account availability, and custody balance remain live checks.
CREATE TABLE campus_model_workspace_accommodation_facts (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  realm_id uuid NOT NULL,
  environment_namespace_id text NOT NULL,
  stay_id uuid NOT NULL,
  source_revision integer NOT NULL CHECK(source_revision>0),
  source_event_id uuid,
  state text NOT NULL CHECK(state IN ('offered','accepted','declined','cancelled','closed')),
  resident_person_id uuid NOT NULL,
  coordinator_person_id uuid NOT NULL,
  recorder_person_id uuid NOT NULL,
  room_id uuid NOT NULL,
  place_id uuid,
  access_mode text NOT NULL CHECK(access_mode IN ('no_tracked_item','existing_access','tracked_required')),
  room_timezone text,
  planned_starts_at timestamptz NOT NULL,
  planned_ends_at timestamptz NOT NULL,
  proposed_ends_at timestamptz,
  actual_move_in_at timestamptz,
  actual_move_out_at timestamptz,
  updated_at timestamptz NOT NULL,
  coordination_receipt jsonb NOT NULL,
  PRIMARY KEY(realm_id,environment_namespace_id,stay_id),
  FOREIGN KEY(environment_namespace_id,realm_id) REFERENCES execution_environment_namespaces(namespace_id,realm_id) ON DELETE CASCADE,
  FOREIGN KEY(source_event_id,realm_id,environment_namespace_id) REFERENCES campus_model_events(id,realm_id,environment_namespace_id) ON DELETE RESTRICT,
  FOREIGN KEY(school_id,stay_id) REFERENCES accommodation_stays(school_id,id) ON DELETE RESTRICT
);
CREATE INDEX campus_model_workspace_accommodation_open_idx ON campus_model_workspace_accommodation_facts
  (school_id,environment_namespace_id,updated_at,stay_id) WHERE state IN('offered','accepted');
ALTER TABLE campus_model_workspace_accommodation_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON campus_model_workspace_accommodation_facts FROM PUBLIC;

INSERT INTO campus_model_workspace_accommodation_facts(school_id,realm_id,environment_namespace_id,stay_id,source_revision,
  source_event_id,state,resident_person_id,coordinator_person_id,recorder_person_id,room_id,place_id,access_mode,room_timezone,
  planned_starts_at,planned_ends_at,proposed_ends_at,actual_move_in_at,actual_move_out_at,updated_at,coordination_receipt)
SELECT stay.school_id,realm.id,namespace.namespace_id,stay.id,stay.revision,event.id,stay.state,stay.resident_person_id,
  stay.coordinator_person_id,stay.recorder_person_id,stay.room_id,stay.place_id,stay.access_mode,stay.room_timezone,
  stay.planned_starts_at,stay.planned_ends_at,stay.proposed_ends_at,stay.actual_move_in_at,stay.actual_move_out_at,stay.updated_at,stay.coordination_receipt
FROM accommodation_stays stay
JOIN operational_realms realm ON realm.legacy_school_id=stay.school_id
JOIN execution_environment_namespaces namespace ON namespace.realm_id=realm.id AND namespace.namespace_id='live:'||stay.school_id::text
LEFT JOIN campus_model_events event ON event.school_id=stay.school_id AND event.realm_id=realm.id
  AND event.environment_namespace_id=namespace.namespace_id AND event.id::text=stay.coordination_receipt->>'event_id'
  AND event.source_domain='accommodation' AND event.source_record_id=stay.id::text AND event.source_revision=stay.revision;
