-- Live service connections use a dedicated non-owner database role. The Core
-- projections and event receipt tables were introduced with default-deny RLS
-- but omitted its service-role policies. Keep RLS enabled and public access
-- revoked. Ownership and institution authorization remain in the DT Core
-- services; only dedicated, server-side runtime principals may access rows.
DO $$
DECLARE
  runtime_name text;
  table_name text;
BEGIN
  FOR runtime_name IN SELECT rolname FROM pg_roles
    WHERE rolname IN ('thatcampus_dt_runtime', 'thatcampus_sales_demo_runtime')
  LOOP
    FOREACH table_name IN ARRAY ARRAY['campus_model_workspace_repair_facts',
      'campus_model_workspace_resource_loan_facts', 'campus_model_workspace_dining_facts',
      'campus_model_workspace_accommodation_facts']
    LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I',table_name,runtime_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I USING (true) WITH CHECK (true)',
        'runtime_' || runtime_name,table_name,runtime_name);
    END LOOP;
    FOREACH table_name IN ARRAY ARRAY['invitation_state_receipts', 'gate_pass_invalidation_receipts',
      'fee_checkout_status_receipts', 'private_owner_change_receipts']
    LOOP
      -- Lifecycle receipts are append-only; current authorization and the
      -- broker need to read them, and owning triggers create them.
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO %I',table_name,runtime_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO %I USING (true)',
        'read_' || runtime_name,table_name,runtime_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO %I WITH CHECK (true)',
        'insert_' || runtime_name,table_name,runtime_name);
    END LOOP;
  END LOOP;
END $$;
