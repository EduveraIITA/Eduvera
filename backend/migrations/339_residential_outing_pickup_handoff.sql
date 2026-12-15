ALTER TABLE departure_plans DROP CONSTRAINT departure_plans_source_check;
ALTER TABLE departure_plans ADD CONSTRAINT departure_plans_source_check CHECK (
  source IN ('default','guardian_request','office_assisted','administrator','transport_assignment','residential_outing')
);
ALTER TABLE departure_plans ADD CONSTRAINT departure_plan_residential_source_check CHECK (
  source<>'residential_outing' OR (mode='guardian_pickup' AND source_reference_id IS NOT NULL)
);

ALTER TABLE residential_outings ADD COLUMN pickup_plan_id uuid,
  ADD FOREIGN KEY (school_id,pickup_plan_id) REFERENCES departure_plans(school_id,id);
CREATE UNIQUE INDEX residential_outing_active_pickup_idx ON residential_outings(school_id,pickup_plan_id)
  WHERE pickup_plan_id IS NOT NULL AND state IN ('approved','away');

ALTER TABLE residential_outing_receipts ADD COLUMN pickup_plan_id uuid,
  ADD COLUMN pickup_plan_revision integer CHECK (pickup_plan_revision > 0),
  ADD CONSTRAINT residential_outing_pickup_receipt_check CHECK (
    (pickup_plan_id IS NULL)=(pickup_plan_revision IS NULL)
  ),
  ADD FOREIGN KEY (school_id,pickup_plan_id) REFERENCES departure_plans(school_id,id);

-- The ordinary passport check still owns guardian/authority/plan validation.
-- A plan originated by an outing additionally requires that exact active source.
ALTER FUNCTION guardian_pickup_pass_current(uuid,uuid,uuid,integer,uuid,timestamptz) RENAME TO guardian_pickup_pass_before_outings;
CREATE FUNCTION guardian_pickup_pass_current(
  institution uuid, learner uuid, plan_id uuid, plan_revision integer, guardian_user uuid, at_time timestamptz
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT guardian_pickup_pass_before_outings(institution,learner,plan_id,plan_revision,guardian_user,at_time)
    AND EXISTS (
      SELECT 1 FROM departure_plans plan WHERE plan.school_id=institution AND plan.id=plan_id
        AND (plan.source<>'residential_outing' OR EXISTS (
          SELECT 1 FROM residential_outings outing
          JOIN accommodation_stays stay ON stay.school_id=outing.school_id AND stay.id=outing.stay_id
          WHERE outing.school_id=institution AND outing.id=plan.source_reference_id
            AND outing.student_id=learner AND outing.authority_id=plan.authority_id AND outing.guardian_user_id=guardian_user
            AND outing.pickup_plan_id=plan.id AND outing.state='approved'
            AND outing.pickup_from<=at_time AND outing.pickup_until>at_time
            AND stay.state='accepted' AND stay.actual_move_in_at<=at_time AND stay.actual_move_out_at IS NULL
            AND outing.return_by<=stay.planned_ends_at
        ))
    )
$$;
REVOKE ALL ON FUNCTION guardian_pickup_pass_current(uuid,uuid,uuid,integer,uuid,timestamptz) FROM PUBLIC;
DO $$ DECLARE runtime_owner text; BEGIN
  SELECT pg_get_userbyid(relowner) INTO runtime_owner FROM pg_class WHERE oid='gate_qr_passes'::regclass;
  EXECUTE format('ALTER FUNCTION guardian_pickup_pass_current(uuid,uuid,uuid,integer,uuid,timestamptz) OWNER TO %I', runtime_owner);
END $$;
