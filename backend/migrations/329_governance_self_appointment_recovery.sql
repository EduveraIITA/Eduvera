-- Early Governance setup created a second person inside the initial authority
-- transaction even when the administrator selected their own app account.
-- Repair only untouched generated proposals whose original founder endpoint and
-- work profile agree. Other authority or identity conflicts still fail closed.
WITH recovery AS (
  SELECT appointment.id, appointment.school_id, duplicate.id AS generated_person_id,
    person.id AS founder_person_id, appointment.linked_user_id
  FROM institution_governance_appointments appointment
  JOIN institution_authority_sources source ON source.school_id=appointment.school_id
    AND source.id=appointment.authority_source_id AND source.code='institution_foundation'
    AND source.created_at=appointment.created_at AND source.created_by=appointment.created_by
  JOIN institution_governance_offices office ON office.school_id=appointment.school_id
    AND office.id=appointment.office_id AND office.authority_source_id=source.id
    AND office.created_at=appointment.created_at AND office.code IN ('principal','director')
  JOIN school_people duplicate ON duplicate.id=appointment.person_id AND duplicate.school_id=appointment.school_id
    AND duplicate.created_at=appointment.created_at AND duplicate.revision=1
    AND duplicate.account_user_id IS NULL AND duplicate.retired_at IS NULL
  JOIN schools school ON school.id=appointment.school_id AND school.onboarding_model='progressive_private'
    AND school.created_by_user_id=appointment.linked_user_id
  JOIN progressive_onboarding_workspaces workspace ON workspace.school_id=school.id
    AND workspace.owner_user_id=appointment.linked_user_id AND workspace.provisioned_for_account_id=appointment.linked_user_id
  JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id=school.id AND endpoint.user_id=appointment.linked_user_id
    AND endpoint.endpoint_kind='account' AND endpoint.provider='thatcampus' AND endpoint.status='active'
    AND endpoint.source_domain='institution_onboarding' AND endpoint.source_record_id=school.id::text
    AND endpoint.metadata->>'relationship'='private_workspace_owner'
    AND endpoint.effective_from<=now() AND (endpoint.effective_until IS NULL OR endpoint.effective_until>now())
  JOIN campus_model_agents agent ON agent.id=endpoint.agent_id AND agent.school_id=school.id
    AND agent.agent_kind='human' AND agent.status='active'
  JOIN school_people person ON person.id=agent.person_id AND person.school_id=school.id AND person.retired_at IS NULL
    AND (person.account_user_id IS NULL OR person.account_user_id=appointment.linked_user_id) AND person.id<>duplicate.id
  WHERE appointment.status='proposed' AND appointment.revision=1 AND appointment.linked_user_id=appointment.created_by
    AND EXISTS (SELECT 1 FROM users account JOIN school_memberships membership ON membership.user_id=account.id
      WHERE account.id=appointment.linked_user_id AND account.is_active AND membership.school_id=school.id
        AND membership.role='admin' AND membership.is_active AND membership.access_scope='campus')
    AND EXISTS (SELECT 1 FROM staff_profiles profile WHERE profile.school_id=school.id AND profile.user_id=appointment.linked_user_id
      AND profile.person_id=person.id AND profile.status='active')
    AND NOT EXISTS (SELECT 1 FROM school_people extra WHERE extra.school_id=school.id
      AND extra.account_user_id=appointment.linked_user_id AND extra.id<>person.id)
    AND NOT EXISTS (SELECT 1 FROM staff_profiles extra WHERE extra.school_id=school.id
      AND extra.user_id=appointment.linked_user_id AND extra.person_id<>person.id)
    AND NOT EXISTS (SELECT 1 FROM students extra WHERE extra.school_id=school.id
      AND extra.user_id=appointment.linked_user_id AND extra.person_id<>person.id)
    AND NOT EXISTS (SELECT 1 FROM guardian_school_profiles extra JOIN parents parent ON parent.id=extra.guardian_id
      WHERE extra.school_id=school.id AND parent.user_id=appointment.linked_user_id AND extra.person_id<>person.id)
    AND EXISTS (SELECT 1 FROM institution_governance_audits audit WHERE audit.school_id=school.id AND audit.actor_id=appointment.linked_user_id
      AND audit.action='governance.authority.draft_prepared' AND audit.target_id=source.id)
    AND NOT EXISTS (SELECT 1 FROM institution_governance_appointments other WHERE other.school_id=school.id
      AND other.linked_user_id=appointment.linked_user_id AND other.id<>appointment.id AND other.person_id<>person.id)
    AND NOT EXISTS (SELECT 1 FROM campus_model_agent_endpoints other JOIN campus_model_agents other_agent ON other_agent.id=other.agent_id
      WHERE other.school_id=school.id AND other.user_id=appointment.linked_user_id AND other.endpoint_kind='account'
        AND other_agent.person_id<>person.id)
), repaired AS (
  UPDATE institution_governance_appointments appointment
  SET person_id=recovery.founder_person_id, revision=appointment.revision+1, updated_at=now()
  FROM recovery WHERE appointment.id=recovery.id AND appointment.revision=1
  RETURNING recovery.*
)
INSERT INTO audit_events (action, school_id, target_type, target_id, request_id, metadata)
SELECT 'governance.authority.self_appointment_recovered', school_id, 'governance_appointment', id, gen_random_uuid(),
  jsonb_build_object('generated_person_id',generated_person_id,'founder_person_id',founder_person_id,
    'linked_user_id',linked_user_id,'source','migration_329')
FROM repaired;
