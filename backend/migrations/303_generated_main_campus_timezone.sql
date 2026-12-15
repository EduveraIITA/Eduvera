-- The generated Main campus originally inherited the institution clock.
-- Only the untouched generated UTC default is eligible for correction.
UPDATE institution_campuses campus SET timezone = school.timezone
FROM schools school
WHERE campus.school_id = school.id AND school.onboarding_model = 'progressive_private'
  AND school.timezone <> 'UTC' AND campus.timezone = 'UTC' AND campus.revision = 1
  AND campus.is_primary AND campus.campus_type = 'main' AND campus.parent_campus_id IS NULL AND campus.code = 'MAIN'
  AND NOT EXISTS (
    SELECT 1 FROM institution_setup_audits audit
    WHERE audit.school_id = campus.school_id AND audit.target_id = campus.id
      AND audit.action IN ('campus.created', 'campus.updated')
  );
