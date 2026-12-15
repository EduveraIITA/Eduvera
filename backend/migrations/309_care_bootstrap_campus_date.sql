CREATE OR REPLACE FUNCTION seed_first_restricted_care_route()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF NEW.role='admin' AND NEW.is_active AND NOT EXISTS (
    SELECT 1 FROM restricted_care_role_assignments
    WHERE school_id=NEW.school_id AND route_kind='primary' AND status='active'
  ) THEN
    INSERT INTO restricted_care_role_assignments(school_id,user_id,role_kind,route_kind,created_by,valid_from)
    SELECT school.id,NEW.user_id,'institution_head','primary',NEW.user_id,
      (CURRENT_TIMESTAMP AT TIME ZONE school.timezone)::date
    FROM schools school WHERE school.id=NEW.school_id
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
