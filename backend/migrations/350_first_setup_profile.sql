-- Keep founder setup separate from governance, campus records and existing resumes.
-- Existing institutions can review their preferences without being placed back in setup.
ALTER TABLE progressive_onboarding_workspaces
  ADD COLUMN first_setup_status varchar(16) NOT NULL DEFAULT 'skipped'
    CHECK (first_setup_status IN ('not_started','draft','complete','skipped')),
  ADD COLUMN first_setup_revision integer NOT NULL DEFAULT 0 CHECK (first_setup_revision >= 0),
  ADD COLUMN first_setup_config jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(first_setup_config) = 'object');

ALTER TABLE progressive_onboarding_workspaces ALTER COLUMN first_setup_status SET DEFAULT 'not_started';

ALTER TABLE progressive_onboarding_audits DROP CONSTRAINT progressive_onboarding_audits_action_check;
ALTER TABLE progressive_onboarding_audits ADD CONSTRAINT progressive_onboarding_audits_action_check
  CHECK (action IN (
    'workspace_provisioned','goals_selected','resume_updated','profile_named',
    'verification_submitted','guidance_selected','first_setup_saved'
  ));

CREATE UNIQUE INDEX progressive_first_setup_request_idx
  ON progressive_onboarding_audits(workspace_id, (metadata->>'request_id'))
  WHERE action = 'first_setup_saved';
