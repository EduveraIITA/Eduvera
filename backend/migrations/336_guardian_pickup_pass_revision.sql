ALTER TABLE gate_qr_passes
  ADD COLUMN plan_revision integer CHECK (plan_revision > 0),
  ADD COLUMN guardian_bound boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT gate_guardian_pass_source_check CHECK (
    NOT guardian_bound OR (kind='pickup' AND plan_id IS NOT NULL AND plan_revision IS NOT NULL)
  );

CREATE INDEX gate_guardian_pass_replacement_idx
  ON gate_qr_passes(school_id, plan_id, created_by)
  WHERE guardian_bound AND used_at IS NULL AND revoked_at IS NULL;

CREATE FUNCTION guardian_pickup_pass_current(
  institution uuid, learner uuid, plan_id uuid, plan_revision integer, guardian_user uuid, at_time timestamptz
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT EXISTS(
    SELECT 1 FROM departure_plans plan
    JOIN schools school ON school.id=plan.school_id
    JOIN departure_collection_authorities authority ON authority.school_id=plan.school_id
      AND authority.student_id=plan.student_id AND authority.id=plan.authority_id
    JOIN guardian_relationships relationship ON relationship.id=authority.guardian_relationship_id
      AND relationship.school_id=plan.school_id AND relationship.student_id=plan.student_id
    JOIN parents parent ON parent.id=relationship.guardian_id AND parent.user_id=guardian_user
    JOIN school_memberships member ON member.school_id=plan.school_id AND member.user_id=guardian_user
      AND member.role='guardian' AND member.is_active
    JOIN users account ON account.id=guardian_user AND account.is_active
    LEFT JOIN departure_policies policy ON policy.school_id=plan.school_id
    WHERE plan.school_id=institution AND plan.student_id=learner AND plan.id=plan_id
      AND plan.revision=plan_revision AND plan.is_current AND plan.state='ready' AND plan.mode='guardian_pickup'
      AND plan.service_date=(at_time AT TIME ZONE school.timezone)::date
      AND authority.status='active' AND authority.valid_from<=plan.service_date
      AND (authority.valid_until IS NULL OR authority.valid_until>=plan.service_date)
      AND COALESCE(policy.enabled,true) AND (policy.enabled_modes IS NULL OR 'guardian_pickup'=ANY(policy.enabled_modes))
  )
$$;
REVOKE ALL ON FUNCTION guardian_pickup_pass_current(uuid,uuid,uuid,integer,uuid,timestamptz) FROM PUBLIC;
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='gate_qr_passes'::regclass;
  EXECUTE format('ALTER FUNCTION guardian_pickup_pass_current(uuid,uuid,uuid,integer,uuid,timestamptz) OWNER TO %I',runtime_owner);
END $$;
