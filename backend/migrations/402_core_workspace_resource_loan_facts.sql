-- Persist the receipt-derived custody balance once per accepted loan revision.
-- This is a shared source fact; the Resources owner remains authoritative.
CREATE TABLE campus_model_workspace_resource_loan_facts (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  realm_id uuid NOT NULL,
  environment_namespace_id text NOT NULL,
  loan_id uuid NOT NULL,
  source_revision integer NOT NULL CHECK(source_revision>0),
  source_event_id uuid,
  title text NOT NULL,
  asset_tag text NOT NULL,
  borrower_person_id uuid NOT NULL,
  custodian_person_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  due_timezone text,
  created_at timestamptz NOT NULL,
  outstanding_count integer NOT NULL CHECK(outstanding_count>=0),
  PRIMARY KEY(realm_id,environment_namespace_id,loan_id),
  FOREIGN KEY(environment_namespace_id,realm_id) REFERENCES execution_environment_namespaces(namespace_id,realm_id) ON DELETE CASCADE,
  FOREIGN KEY(source_event_id,realm_id,environment_namespace_id) REFERENCES campus_model_events(id,realm_id,environment_namespace_id) ON DELETE RESTRICT,
  FOREIGN KEY(loan_id,school_id) REFERENCES resource_loans(id,school_id) ON DELETE RESTRICT
);
CREATE INDEX campus_model_workspace_loan_borrower_idx ON campus_model_workspace_resource_loan_facts
  (school_id,environment_namespace_id,borrower_person_id,due_at,loan_id) WHERE outstanding_count>0;
CREATE INDEX campus_model_workspace_loan_custodian_idx ON campus_model_workspace_resource_loan_facts
  (school_id,environment_namespace_id,custodian_person_id,due_at,loan_id) WHERE outstanding_count>0;
ALTER TABLE campus_model_workspace_resource_loan_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON campus_model_workspace_resource_loan_facts FROM PUBLIC;

INSERT INTO campus_model_workspace_resource_loan_facts(school_id,realm_id,environment_namespace_id,loan_id,source_revision,source_event_id,
  title,asset_tag,borrower_person_id,custodian_person_id,due_at,due_timezone,created_at,outstanding_count)
SELECT loan.school_id,realm.id,namespace.namespace_id,loan.id,loan.revision,event.id,
  loan.item_name,loan.asset_tag,loan.borrower_person_id,loan.custodian_person_id,loan.due_at,loan.due_timezone,loan.created_at,state.outstanding_count
FROM resource_loans loan
JOIN resource_loan_status state ON state.school_id=loan.school_id AND state.id=loan.id
JOIN operational_realms realm ON realm.legacy_school_id=loan.school_id
JOIN execution_environment_namespaces namespace ON namespace.realm_id=realm.id AND namespace.namespace_id='live:'||loan.school_id::text
LEFT JOIN LATERAL (
  SELECT e.id FROM campus_model_events e
  WHERE e.school_id=loan.school_id AND e.realm_id=realm.id AND e.environment_namespace_id=namespace.namespace_id
    AND e.source_domain='resource_loans' AND e.source_record_id=loan.id::text AND e.source_revision=loan.revision
  ORDER BY e.id LIMIT 1
) event ON true;
