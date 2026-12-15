-- An audited withdrawal of a direct check-in leaves its registration at the
-- checkpoint. A new direct registration still enters through observed entry.
ALTER TABLE gate_visitors DROP CONSTRAINT gate_direct_visit_state;
ALTER TABLE gate_visitors ADD CONSTRAINT gate_direct_visit_state CHECK (
  host_user_id IS NOT NULL OR (
    decided_by IS NULL AND
    (state IN ('inside','out') AND checked_in_at IS NOT NULL
      OR state='approved' AND revision>1 AND checked_in_at IS NULL AND checked_out_at IS NULL)
  )
);
