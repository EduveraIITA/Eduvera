-- Earlier private workspaces could have an unfinished work profile on a second
-- person alongside the original founder endpoint. The endpoint's authenticated
-- provisioning lineage is authoritative, even while the current resolver denies
-- both rows because of the conflicting work profile.
WITH recovered AS (
  SELECT school.id AS school_id, owner.id AS user_id, agent.person_id AS founder_person_id,
    profile.id AS duplicate_profile_id, duplicate.id AS duplicate_person_id
  FROM progressive_onboarding_workspaces workspace
  JOIN schools school ON school.id = workspace.school_id
    AND school.onboarding_model = 'progressive_private'
    AND school.created_by_user_id = workspace.provisioned_for_account_id
    AND workspace.owner_user_id = workspace.provisioned_for_account_id
  JOIN users owner ON owner.id = workspace.owner_user_id AND owner.is_active
  JOIN school_memberships membership ON membership.school_id = school.id AND membership.user_id = owner.id
    AND membership.role = 'admin' AND membership.is_active AND membership.access_scope = 'campus'
  JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id = school.id AND endpoint.user_id = owner.id
    AND endpoint.endpoint_kind = 'account' AND endpoint.provider = 'thatcampus' AND endpoint.status = 'active'
    AND endpoint.effective_from <= now() AND endpoint.effective_until IS NULL
    AND endpoint.source_domain = 'institution_onboarding' AND endpoint.source_record_id = school.id::text
    AND endpoint.metadata->>'relationship' = 'private_workspace_owner'
  JOIN campus_model_agents agent ON agent.school_id = school.id AND agent.id = endpoint.agent_id
    AND agent.agent_kind = 'human' AND agent.status = 'active'
  JOIN school_people founder ON founder.id = agent.person_id AND founder.school_id = school.id AND founder.retired_at IS NULL
    AND (founder.account_user_id IS NULL OR founder.account_user_id = owner.id)
  JOIN staff_profiles profile ON profile.school_id = school.id AND profile.user_id = owner.id
    AND profile.person_id <> founder.id AND profile.status = 'onboarding' AND profile.revision = 1
    AND profile.created_by = owner.id AND profile.updated_by = owner.id
    AND profile.staff_code = 'STF-001'
  JOIN school_people duplicate ON duplicate.id = profile.person_id AND duplicate.school_id = school.id
    AND duplicate.account_user_id IS NULL AND duplicate.retired_at IS NULL AND duplicate.revision = 1
    AND lower(trim(concat_ws(' ', duplicate.first_name, duplicate.last_name))) = 'account owner'
  WHERE EXISTS (SELECT 1 FROM progressive_onboarding_audits audit WHERE audit.workspace_id = workspace.id
    AND audit.actor_id = owner.id AND audit.action = 'workspace_provisioned')
    AND NOT EXISTS (SELECT 1 FROM staff_profiles other WHERE other.school_id = school.id AND other.person_id = founder.id)
    AND NOT EXISTS (SELECT 1 FROM staff_onboarding_items item WHERE item.staff_profile_id = profile.id
      AND item.item_key <> 'account_access' AND item.completed_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM school_people person WHERE person.school_id = school.id
      AND person.account_user_id = owner.id AND person.id <> founder.id)
    AND NOT EXISTS (SELECT 1 FROM students student WHERE student.school_id = school.id AND student.user_id = owner.id
      AND student.person_id <> founder.id)
    AND NOT EXISTS (SELECT 1 FROM guardian_school_profiles guardian JOIN parents parent ON parent.id = guardian.guardian_id
      WHERE guardian.school_id = school.id AND parent.user_id = owner.id AND guardian.person_id <> founder.id)
    AND NOT EXISTS (SELECT 1 FROM institution_governance_appointments appointment
      WHERE appointment.school_id = school.id AND appointment.linked_user_id = owner.id AND appointment.person_id <> founder.id)
    AND NOT EXISTS (SELECT 1 FROM campus_model_agents other JOIN campus_model_agent_endpoints link ON link.agent_id = other.id
      WHERE other.school_id = school.id AND other.person_id = duplicate.id AND link.endpoint_kind = 'account')
), detached AS (
  UPDATE staff_profiles profile SET user_id = NULL
  FROM recovered row WHERE profile.id = row.duplicate_profile_id
  RETURNING row.*
), renamed AS (
  UPDATE school_people person SET first_name = trim(account.first_name), last_name = trim(account.last_name),
    revision = person.revision + 1
  FROM detached JOIN users account ON account.id = detached.user_id
  WHERE person.id = detached.founder_person_id AND person.school_id = detached.school_id
    AND lower(trim(concat_ws(' ', person.first_name, person.last_name))) IN ('account owner', 'campus administrator')
    AND trim(concat_ws(' ', account.first_name, account.last_name)) <> ''
    AND (person.first_name, person.last_name) IS DISTINCT FROM (trim(account.first_name), trim(account.last_name))
  RETURNING person.school_id, person.id, trim(concat_ws(' ', person.first_name, person.last_name)) AS label
), agent_label AS (
  UPDATE campus_model_agents agent SET label = renamed.label, revision = agent.revision + 1, updated_at = now()
  FROM renamed WHERE agent.school_id = renamed.school_id AND agent.person_id = renamed.id
    AND agent.agent_kind = 'human' AND agent.label IS DISTINCT FROM renamed.label
), created AS (
  INSERT INTO staff_profiles (school_id, user_id, person_id, staff_code, staff_kind, designation, employment_type,
    joined_on, status, created_by, updated_by)
  SELECT school_id, user_id, founder_person_id, 'OPS-' || replace(user_id::text, '-', ''),
    'non_teaching', 'Campus administrator', 'unspecified', NULL, 'active', user_id, user_id
  FROM detached
  RETURNING school_id, user_id, person_id, id
)
INSERT INTO audit_events (action, actor_id, school_id, target_type, target_id, request_id, ip_hash, metadata)
SELECT 'institution.founder_identity.recovered', created.user_id, created.school_id, 'staff_profile', created.id,
  gen_random_uuid(), NULL, jsonb_build_object('retained_work_profile_id', detached.duplicate_profile_id,
    'retained_person_id', detached.duplicate_person_id, 'founder_person_id', created.person_id)
FROM created JOIN detached ON created.school_id = detached.school_id AND created.user_id = detached.user_id;
