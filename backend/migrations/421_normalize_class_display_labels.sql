-- Institution-specific labels (Grade 10, Year 2, B.Tech) are already names.
CREATE OR REPLACE FUNCTION academic_class_label(kind text, grade text, section text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT concat_ws(' ',CASE WHEN kind <> 'coaching_batch' AND btrim(grade) ~ '^[0-9]+$' THEN 'Class' END,
    nullif(btrim(grade),''),nullif(btrim(section),''));
$$;
-- Keep existing numeric Grade chat labels and search compatibility. Named
-- grades, years, and coaching groups already carry their full display name.
CREATE FUNCTION academic_class_chat_label(kind text, grade text, section text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN kind <> 'coaching_batch' AND btrim(grade) ~ '^[0-9]+$'
    THEN 'Grade '||grade||' · '||section ELSE academic_class_label(kind,grade,section) END;
$$;
DO $$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('chat_reconcile_class_group(uuid,uuid,boolean)'::regprocedure) INTO definition;
  IF position('''Grade ''||classroom.grade||'' · ''||classroom.section' in definition)=0 THEN
    RAISE EXCEPTION 'The class chat title source changed; review this migration';
  END IF;
  EXECUTE replace(definition, '''Grade ''||classroom.grade||'' · ''||classroom.section',
    'academic_class_chat_label(classroom.cohort_kind,classroom.grade,classroom.section)');
END $$;
-- Only neutral, automatically generated titles which match the old exact
-- expression are changed. User-selected conversation titles remain intact.
UPDATE chat_conversations conversation SET title=academic_class_chat_label(classroom.cohort_kind,classroom.grade,classroom.section)
FROM class_sections classroom WHERE conversation.school_id=classroom.school_id AND conversation.class_section_id=classroom.id
  AND conversation.group_type='student_group' AND conversation.context_student_id IS NULL AND conversation.created_by IS NULL
  AND conversation.title='Grade '||classroom.grade||' · '||classroom.section
  AND conversation.title IS DISTINCT FROM academic_class_chat_label(classroom.cohort_kind,classroom.grade,classroom.section);
