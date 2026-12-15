-- A teaching appointment and the ability to receive work in the app are separate.
ALTER TABLE schedule_periods ADD COLUMN teacher_person_id uuid REFERENCES school_people(id);
ALTER TABLE schedule_periods ADD CONSTRAINT schedule_period_one_teacher
  CHECK (teacher_person_id IS NULL OR (teacher_user_id IS NULL AND slot_type='class'));

CREATE FUNCTION validate_schedule_teacher_person() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.teacher_person_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM schedule_versions version
    JOIN staff_profiles staff ON staff.school_id=version.school_id AND staff.person_id=NEW.teacher_person_id
    JOIN school_people person ON person.school_id=version.school_id AND person.id=staff.person_id
    WHERE version.id=NEW.version_id AND version.planning_origin='academic'
      AND staff.status='active' AND person.retired_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Teacher outside active institution staff';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER schedule_teacher_person_scope BEFORE INSERT OR UPDATE ON schedule_periods
  FOR EACH ROW EXECUTE FUNCTION validate_schedule_teacher_person();

-- The listed on-site worker is not the inbox owner or a verification delegate.
ALTER TABLE facilities_intake_rules ADD COLUMN offline_worker_person_id uuid;
ALTER TABLE facilities_intake_rules ADD CONSTRAINT facilities_rule_offline_worker_scope
  FOREIGN KEY (school_id,offline_worker_person_id) REFERENCES school_people(school_id,id);
ALTER TABLE facilities_intake_rules ADD CONSTRAINT facilities_rule_worker_not_route
  CHECK (offline_worker_person_id IS DISTINCT FROM handler_person_id);
