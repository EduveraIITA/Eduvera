ALTER TABLE staff_responsibility_types DROP CONSTRAINT staff_role_context;
ALTER TABLE staff_responsibility_types ADD CONSTRAINT staff_role_context
  CHECK (context_kind IN ('institution','class','event','assessment','trip','restricted_care','task','campus','building'));

ALTER TABLE staff_responsibility_assignments
  ADD COLUMN campus_id uuid,
  ADD COLUMN building_id uuid REFERENCES campus_spaces(id),
  ADD FOREIGN KEY (campus_id,school_id) REFERENCES institution_campuses(id,school_id),
  ADD CONSTRAINT staff_scoped_assignment_exclusive CHECK (
    num_nonnulls(campus_id,building_id) <= 1 AND
    (num_nonnulls(campus_id,building_id) = 0 OR num_nonnulls(class_section_id,subject_id,event_id) = 0)
  );

CREATE FUNCTION validate_timetable_scope_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE context text;
BEGIN
  SELECT context_kind INTO context FROM staff_responsibility_types
    WHERE id=NEW.responsibility_type_id AND school_id=NEW.school_id;
  IF (context='campus') IS DISTINCT FROM (NEW.campus_id IS NOT NULL)
    OR (context='building') IS DISTINCT FROM (NEW.building_id IS NOT NULL)
    OR NEW.building_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM campus_spaces WHERE id=NEW.building_id AND school_id=NEW.school_id AND kind='building'
    ) THEN
    RAISE EXCEPTION 'Responsibility scope must match the role and belong to its institution' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_timetable_scope_assignment BEFORE INSERT OR UPDATE OF campus_id,building_id,responsibility_type_id,school_id
  ON staff_responsibility_assignments FOR EACH ROW EXECUTE FUNCTION validate_timetable_scope_assignment();
REVOKE ALL ON FUNCTION validate_timetable_scope_assignment() FROM PUBLIC;

CREATE OR REPLACE FUNCTION staff_role_allowed_permissions(context text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT CASE context
  WHEN 'institution' THEN ARRAY['calendar.manage','gate.manage','members.invite','sis.manage','fees.manage','resources.manage','facilities.manage','accommodation.manage','dining.manage','attendance.view','attendance.record','attendance.review','departure.manage','messages.view','messages.send','groups.create','ai.use','learning.sessions.manage']
  WHEN 'class' THEN ARRAY['attendance.view','attendance.record','photo.use','timetable.view','followups.manage','messages.view','messages.send','groups.create','reports.comment','events.view','events.manage','ai.use','learning.work.publish','learning.assignments.manage','learning.sessions.manage']
  WHEN 'campus' THEN ARRAY['schedule.scope.view']
  WHEN 'building' THEN ARRAY['schedule.scope.view']
  WHEN 'event' THEN ARRAY['events.view','events.manage','events.attendance']
  WHEN 'assessment' THEN ARRAY['assessments.view','assessments.mark','assessments.moderate']
  WHEN 'trip' THEN ARRAY['departure.collect'] ELSE ARRAY[]::text[] END
$$;

CREATE OR REPLACE FUNCTION ensure_live_responsibility_scope(
  p_school_id uuid,
  p_context_kind text,
  p_scope_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE resolved_realm_id uuid;
DECLARE resolved_namespace_id text;
DECLARE resolved_kind text;
DECLARE resolved_domain text;
DECLARE resolved_label text;
DECLARE resolved_lifecycle text;
DECLARE resolved_source_revision integer;
DECLARE resolved_entity_id uuid;
BEGIN
  SELECT realm.id,namespace.namespace_id
  INTO resolved_realm_id,resolved_namespace_id
  FROM operational_realms realm
  JOIN execution_environment_namespaces namespace
    ON namespace.realm_id=realm.id AND namespace.environment_kind='live'
      AND namespace.status='active'
  WHERE realm.legacy_school_id=p_school_id AND realm.status IN ('setup','active');
  IF resolved_realm_id IS NULL OR resolved_namespace_id IS NULL THEN
    RAISE EXCEPTION 'The assignment institution has no active Live operational realm'
      USING ERRCODE='23514';
  END IF;

  IF p_context_kind='institution' THEN
    IF p_scope_id IS DISTINCT FROM p_school_id THEN
      RAISE EXCEPTION 'Institution responsibility scope must identify its own institution'
        USING ERRCODE='23514';
    END IF;
    SELECT 'institution','institutions',school.name,'active',1
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM schools school WHERE school.id=p_school_id;
  ELSIF p_context_kind='campus' THEN
    SELECT 'campus','campus_topology',campus.name,campus.status,campus.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM institution_campuses campus WHERE campus.school_id=p_school_id AND campus.id=p_scope_id;
  ELSIF p_context_kind='building' THEN
    SELECT 'space','campus_topology',space.name,space.status,space.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM campus_spaces space WHERE space.school_id=p_school_id AND space.id=p_scope_id AND space.kind='building';
  ELSIF p_context_kind='class' THEN
    SELECT 'class','academic_structure','Class '||section.grade||section.section,'active',section.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM class_sections section WHERE section.school_id=p_school_id AND section.id=p_scope_id;
  ELSIF p_context_kind='event' THEN
    SELECT 'event','events',event.title,
      CASE WHEN event.status='draft' THEN 'planned'
        WHEN event.status IN ('cancelled','completed') THEN 'inactive' ELSE 'active' END,
      event.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM campus_events event WHERE event.school_id=p_school_id AND event.id=p_scope_id;
  ELSIF p_context_kind='assessment' THEN
    SELECT 'assessment','assessments',assessment.title,
      CASE WHEN assessment.status='draft' THEN 'planned'
        WHEN assessment.status='cancelled' THEN 'inactive' ELSE 'active' END,
      assessment.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM assessments assessment
    WHERE assessment.school_id=p_school_id AND assessment.id=p_scope_id;
  ELSIF p_context_kind='trip' THEN
    SELECT 'trip','transport',route.name,
      CASE WHEN trip.state IN ('planned','boarding','in_progress') THEN 'active' ELSE 'inactive' END,
      trip.revision
    INTO resolved_kind,resolved_domain,resolved_label,resolved_lifecycle,resolved_source_revision
    FROM transport_trips trip
    JOIN transport_routes route ON route.id=trip.route_id AND route.school_id=trip.school_id
    WHERE trip.school_id=p_school_id AND trip.id=p_scope_id;
  ELSE
    RAISE EXCEPTION 'Unsupported responsibility scope kind: %',p_context_kind
      USING ERRCODE='23514';
  END IF;

  IF resolved_kind IS NULL THEN
    RAISE EXCEPTION 'The responsibility scope does not exist in its owning domain'
      USING ERRCODE='23514';
  END IF;

  INSERT INTO campus_model_entities(
    school_id,realm_id,environment_namespace_id,kind,domain,domain_id,label,
    lifecycle_state,source_revision,metadata
  ) VALUES(
    p_school_id,resolved_realm_id,resolved_namespace_id,resolved_kind,resolved_domain,
    p_scope_id::text,resolved_label,resolved_lifecycle,resolved_source_revision,
    jsonb_build_object('registered_by','responsibility_assignment_projection.v1')
  ) ON CONFLICT(realm_id,environment_namespace_id,domain,domain_id) DO UPDATE SET
    kind=EXCLUDED.kind,
    label=EXCLUDED.label,
    lifecycle_state=EXCLUDED.lifecycle_state,
    source_revision=GREATEST(campus_model_entities.source_revision,EXCLUDED.source_revision),
    metadata=campus_model_entities.metadata||EXCLUDED.metadata,
    revision=CASE WHEN campus_model_entities.kind IS DISTINCT FROM EXCLUDED.kind
        OR campus_model_entities.label IS DISTINCT FROM EXCLUDED.label
        OR campus_model_entities.lifecycle_state IS DISTINCT FROM EXCLUDED.lifecycle_state
        OR campus_model_entities.source_revision<EXCLUDED.source_revision
      THEN campus_model_entities.revision+1 ELSE campus_model_entities.revision END,
    updated_at=CASE WHEN campus_model_entities.kind IS DISTINCT FROM EXCLUDED.kind
        OR campus_model_entities.label IS DISTINCT FROM EXCLUDED.label
        OR campus_model_entities.lifecycle_state IS DISTINCT FROM EXCLUDED.lifecycle_state
        OR campus_model_entities.source_revision<EXCLUDED.source_revision
      THEN now() ELSE campus_model_entities.updated_at END
  RETURNING id INTO resolved_entity_id;
  RETURN resolved_entity_id;
END $$;

-- Extend the existing read projection. Native assignment IDs, revision, and
-- owner shape are identical for each branch of this view.
DO $$
DECLARE definition text;
BEGIN
  SELECT regexp_replace(pg_get_viewdef('staff_role_bindings'::regclass,true), ';[[:space:]]*$', '') INTO definition;
  EXECUTE 'CREATE OR REPLACE VIEW staff_role_bindings AS ' || definition || $extension$
  UNION ALL
  SELECT a.school_id,p.user_id,a.id,'assignment'::text,r.id,r.name,r.context_kind,
    COALESCE(a.campus_id,a.building_id),NULL::uuid,
    CASE WHEN a.building_id IS NULL THEN campus.name::text ELSE campus.name||' › '||building.name END,
    a.starts_on,a.ends_on,a.status,r.capability_permissions,r.is_active AND campus.status='active'
      AND (building.id IS NULL OR building.status='active'),a.revision,a.created_at
  FROM staff_responsibility_assignments a
  JOIN staff_profiles p ON p.id=a.staff_profile_id AND p.school_id=a.school_id
  JOIN staff_responsibility_types r ON r.id=a.responsibility_type_id AND r.school_id=a.school_id
  LEFT JOIN campus_spaces building ON building.id=a.building_id AND building.school_id=a.school_id AND building.kind='building'
  JOIN institution_campuses campus ON campus.id=COALESCE(a.campus_id,building.campus_id) AND campus.school_id=a.school_id
  WHERE ((r.context_kind='campus' AND a.campus_id IS NOT NULL) OR (r.context_kind='building' AND building.id IS NOT NULL))
    AND r.capability_permissions <@ staff_role_allowed_permissions(r.context_kind)
  $extension$;
END $$;
