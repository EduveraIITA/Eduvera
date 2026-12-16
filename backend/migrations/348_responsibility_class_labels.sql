-- Keep responsibility scope labels consistent with the owning academic group.
-- The resolver's existing role, scope and namespace checks are unchanged.
DO $$
DECLARE source text;
DECLARE old_expression text := '''Class ''||section.grade||section.section';
DECLARE new_expression text := 'academic_class_label(section.cohort_kind,section.grade,section.section)';
BEGIN
  SELECT pg_get_functiondef('ensure_live_responsibility_scope(uuid,text,uuid)'::regprocedure) INTO source;
  IF strpos(source, old_expression) = 0 THEN
    RAISE EXCEPTION 'Unexpected responsibility class label resolver';
  END IF;
  EXECUTE replace(source, old_expression, new_expression);
END $$;

-- Correct only the exact legacy-generated label, in the institution's Live
-- namespace. Other namespaces and independently changed labels stay intact.
UPDATE campus_model_entities entity
SET label=academic_class_label(section.cohort_kind,section.grade,section.section),
    revision=entity.revision+1, updated_at=now()
FROM class_sections section, execution_environment_namespaces namespace
WHERE entity.school_id=section.school_id
  AND entity.domain='academic_structure' AND entity.kind='class'
  AND entity.domain_id=section.id::text
  AND entity.metadata->>'registered_by'='responsibility_assignment_projection.v1'
  AND namespace.realm_id=entity.realm_id
  AND namespace.namespace_id=entity.environment_namespace_id
  AND namespace.environment_kind='live'
  AND entity.label='Class '||section.grade||section.section
  AND entity.label IS DISTINCT FROM academic_class_label(section.cohort_kind,section.grade,section.section);

-- A batch/class change can change the prefix even if its name does not change.
DROP TRIGGER responsibility_projection_class_scope ON class_sections;
CREATE TRIGGER responsibility_projection_class_scope
  AFTER INSERT OR UPDATE OF grade,section,cohort_kind,revision ON class_sections
  FOR EACH ROW EXECUTE FUNCTION reconcile_campus_responsibility_write();
