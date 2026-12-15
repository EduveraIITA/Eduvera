DO $$
DECLARE source text; anchor text;
BEGIN
  SELECT pg_get_functiondef('ensure_live_responsibility_scope(uuid,text,uuid)'::regprocedure) INTO source;
  anchor := '  ELSIF p_context_kind=''building'' THEN';
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Unexpected department responsibility scope resolver'; END IF;
  EXECUTE replace(source,anchor,$history$
    IF resolved_kind IS NULL THEN
      SELECT 'department','organization_department',node.value->>'name','inactive',history.revision
      INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
      FROM organization_structure_revisions history CROSS JOIN LATERAL jsonb_array_elements(history.nodes) node(value)
      WHERE history.school_id=p_school_id AND node.value->>'id'=p_scope_id::text AND node.value->>'kind'='department'
      ORDER BY history.revision DESC LIMIT 1;
    END IF;
$history$ || anchor);

  SELECT regexp_replace(pg_get_viewdef('staff_role_bindings'::regclass,true), ';[[:space:]]*$', '') INTO source;
  EXECUTE 'CREATE OR REPLACE VIEW staff_role_bindings AS ' || source || $view$
  UNION ALL
  SELECT a.school_id,p.user_id,a.id,'assignment'::text,r.id,r.name,r.context_kind,a.department_id,NULL::uuid,
    COALESCE(NULLIF(a.scope_label,''),'Former department')::text,
    a.starts_on,a.ends_on,a.status,r.capability_permissions,false,a.revision,a.created_at
  FROM staff_responsibility_assignments a
  JOIN staff_profiles p ON p.id=a.staff_profile_id AND p.school_id=a.school_id
  JOIN staff_responsibility_types r ON r.id=a.responsibility_type_id AND r.school_id=a.school_id AND r.context_kind='department'
  WHERE a.department_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM organization_nodes node WHERE node.school_id=a.school_id AND node.id=a.department_id AND node.kind='department'
  )
  $view$;
END $$;
