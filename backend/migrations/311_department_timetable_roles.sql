ALTER TABLE staff_responsibility_types DROP CONSTRAINT staff_role_context;
ALTER TABLE staff_responsibility_types ADD CONSTRAINT staff_role_context
  CHECK (context_kind IN ('institution','class','event','assessment','trip','restricted_care','task','campus','building','department'));

ALTER TABLE staff_responsibility_assignments
  ADD COLUMN department_id uuid,
  ADD COLUMN department_staff_ids uuid[] NOT NULL DEFAULT '{}',
  DROP CONSTRAINT staff_scoped_assignment_exclusive;
ALTER TABLE staff_responsibility_assignments ADD CONSTRAINT staff_scoped_assignment_exclusive CHECK (
  num_nonnulls(campus_id,building_id,department_id) <= 1 AND
  (num_nonnulls(campus_id,building_id,department_id) = 0 OR num_nonnulls(class_section_id,subject_id,event_id) = 0) AND
  (department_id IS NOT NULL OR cardinality(department_staff_ids) = 0)
);

-- A reporting link can shrink the live intersection of an appointment. New
-- chart members need a new explicit appointment before their lessons enter it.
CREATE FUNCTION department_timetable_staff(tenant uuid, department uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  WITH RECURSIVE nodes AS (
    SELECT id,head_staff_id FROM organization_nodes WHERE school_id=tenant AND id=department AND kind='department'
    UNION
    SELECT child.id,child.head_staff_id FROM organization_nodes child JOIN nodes parent ON child.parent_id=parent.id
    WHERE child.school_id=tenant
  ), members AS (
    SELECT head_staff_id AS id FROM nodes WHERE head_staff_id IS NOT NULL
    UNION SELECT member.staff_id FROM organization_node_members member JOIN nodes node ON node.id=member.node_id WHERE member.school_id=tenant
  )
  SELECT ARRAY(SELECT staff.id FROM members member JOIN staff_profiles staff ON staff.school_id=tenant AND staff.id=member.id
    WHERE staff.status='active' AND staff.person_id IS NOT NULL ORDER BY staff.id);
$$;
REVOKE ALL ON FUNCTION department_timetable_staff(uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION validate_timetable_scope_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE context text;
BEGIN
  SELECT context_kind INTO context FROM staff_responsibility_types
    WHERE id=NEW.responsibility_type_id AND school_id=NEW.school_id;
  IF (context='campus') IS DISTINCT FROM (NEW.campus_id IS NOT NULL)
    OR (context='building') IS DISTINCT FROM (NEW.building_id IS NOT NULL)
    OR (context='department') IS DISTINCT FROM (NEW.department_id IS NOT NULL)
    OR NEW.building_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM campus_spaces WHERE id=NEW.building_id AND school_id=NEW.school_id AND kind='building'
    ) THEN
    RAISE EXCEPTION 'Responsibility scope must match the role and belong to its institution' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND NEW.department_id IS NOT NULL THEN
    NEW.department_staff_ids := department_timetable_staff(NEW.school_id,NEW.department_id);
    IF cardinality(NEW.department_staff_ids)=0 THEN
      RAISE EXCEPTION 'Department appointments require current staff in the reporting structure' USING ERRCODE='23514';
    END IF;
  ELSIF TG_OP='UPDATE' AND (NEW.department_id IS DISTINCT FROM OLD.department_id
    OR NEW.department_staff_ids IS DISTINCT FROM OLD.department_staff_ids) THEN
    RAISE EXCEPTION 'Department identity and reviewed staff are fixed for this appointment' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER validate_timetable_scope_assignment ON staff_responsibility_assignments;
CREATE TRIGGER validate_timetable_scope_assignment BEFORE INSERT OR UPDATE OF campus_id,building_id,department_id,department_staff_ids,responsibility_type_id,school_id
  ON staff_responsibility_assignments FOR EACH ROW EXECUTE FUNCTION validate_timetable_scope_assignment();

DO $$
DECLARE source text; anchor text;
BEGIN
  SELECT pg_get_functiondef('staff_role_allowed_permissions(text)'::regprocedure) INTO source;
  anchor := '  WHEN ''building'' THEN ARRAY[''schedule.scope.view'']';
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Unexpected scoped role policy'; END IF;
  EXECUTE replace(source,anchor,anchor || E'\n  WHEN ''department'' THEN ARRAY[''schedule.scope.view'']');

  SELECT pg_get_functiondef('ensure_live_responsibility_scope(uuid,text,uuid)'::regprocedure) INTO source;
  anchor := '  ELSIF p_context_kind=''building'' THEN';
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Unexpected responsibility scope resolver'; END IF;
  EXECUTE replace(source,anchor,$scope$
  ELSIF p_context_kind='department' THEN
    SELECT 'department','organization_department',node.name,'active',GREATEST(structure.revision,1)
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM organization_nodes node JOIN organization_structures structure ON structure.school_id=node.school_id
    WHERE node.school_id=p_school_id AND node.id=p_scope_id AND node.kind='department';
$scope$ || anchor);

  SELECT regexp_replace(pg_get_viewdef('staff_role_bindings'::regclass,true), ';[[:space:]]*$', '') INTO source;
  EXECUTE 'CREATE OR REPLACE VIEW staff_role_bindings AS ' || source || $view$
  UNION ALL
  SELECT a.school_id,p.user_id,a.id,'assignment'::text,r.id,r.name,r.context_kind,a.department_id,NULL::uuid,node.name::text,
    a.starts_on,a.ends_on,a.status,r.capability_permissions,r.is_active,a.revision,a.created_at
  FROM staff_responsibility_assignments a
  JOIN staff_profiles p ON p.id=a.staff_profile_id AND p.school_id=a.school_id
  JOIN staff_responsibility_types r ON r.id=a.responsibility_type_id AND r.school_id=a.school_id AND r.context_kind='department'
  JOIN organization_nodes node ON node.school_id=a.school_id AND node.id=a.department_id AND node.kind='department'
  WHERE r.capability_permissions <@ staff_role_allowed_permissions(r.context_kind)
  $view$;
END $$;

DO $$
DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='staff_profiles'::regclass;
  EXECUTE format('ALTER FUNCTION department_timetable_staff(uuid,uuid) OWNER TO %I',owner_name);
END $$;
