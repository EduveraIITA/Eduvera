-- Reuse the exact active founder identity. Existing Work Profiles, including
-- inactive and conflicting profiles, remain under their owning workflow.
INSERT INTO staff_profiles (
  school_id, user_id, person_id, staff_code, staff_kind, designation,
  employment_type, joined_on, status, created_by, updated_by
)
SELECT school.id, founder.id, endpoint.person_id, 'OPS-' || replace(founder.id::text, '-', ''),
  'non_teaching', 'Campus administrator', 'unspecified', NULL, 'active', founder.id, founder.id
FROM schools school
JOIN users founder ON founder.id = school.created_by_user_id AND founder.is_active
JOIN progressive_onboarding_workspaces workspace
  ON workspace.school_id = school.id AND workspace.provisioned_for_account_id = founder.id
JOIN school_memberships membership ON membership.school_id = school.id AND membership.user_id = founder.id
  AND membership.role = 'admin' AND membership.is_active AND membership.access_scope = 'campus'
JOIN LATERAL campus_model_current_account_endpoints(school.id, founder.id, now()) endpoint ON true
JOIN campus_model_agent_endpoints origin ON origin.id = endpoint.endpoint_id
  AND origin.source_domain = 'institution_onboarding' AND origin.source_record_id = school.id::text
  AND origin.metadata->>'relationship' = 'private_workspace_owner'
WHERE school.onboarding_model = 'progressive_private'
  AND NOT EXISTS (
    SELECT 1 FROM staff_profiles profile
    WHERE profile.school_id = school.id AND (profile.user_id = founder.id OR profile.person_id = endpoint.person_id)
  )
ON CONFLICT DO NOTHING;
