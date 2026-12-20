-- Adult learner wellbeing is a separately configured purpose within the restricted owner.
-- Existing school cases, team assignments, and historic command receipts retain their purpose.
ALTER TABLE restricted_care_role_assignments
  ADD COLUMN care_kind text NOT NULL DEFAULT 'child_safeguarding'
    CHECK (care_kind IN ('child_safeguarding', 'learner_wellbeing'));
DROP INDEX restricted_care_active_role_idx;
CREATE UNIQUE INDEX restricted_care_active_role_idx
  ON restricted_care_role_assignments(school_id,user_id,role_kind,route_kind,care_kind)
  WHERE status='active';

ALTER TABLE restricted_care_cases
  ADD COLUMN care_kind text NOT NULL DEFAULT 'child_safeguarding'
    CHECK (care_kind IN ('child_safeguarding', 'learner_wellbeing')),
  ADD COLUMN learner_person_id uuid,
  ADD FOREIGN KEY(school_id,learner_person_id) REFERENCES school_people(school_id,id) ON DELETE RESTRICT,
  ADD CONSTRAINT restricted_care_subject_kind_check CHECK (
    (care_kind = 'child_safeguarding' AND learner_person_id IS NULL)
    OR (care_kind = 'learner_wellbeing' AND student_id IS NULL AND source_kind <> 'child_disclosure' AND concern_category <> 'neglect')
  );
CREATE INDEX restricted_care_learner_idx ON restricted_care_cases(school_id,learner_person_id)
  WHERE learner_person_id IS NOT NULL;

-- Evidence and routing purpose cannot later be changed. Enrollment eligibility is
-- checked when linking, never when maintaining historical case evidence.
CREATE FUNCTION preserve_restricted_care_purpose() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.care_kind IS DISTINCT FROM OLD.care_kind THEN
    RAISE EXCEPTION 'Restricted care purpose cannot be changed' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='restricted_care_cases' AND
     ((to_jsonb(NEW)->>'learner_person_id') IS DISTINCT FROM (to_jsonb(OLD)->>'learner_person_id')) THEN
    RAISE EXCEPTION 'Restricted care learner identity cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER restricted_care_case_purpose_guard BEFORE UPDATE ON restricted_care_cases
  FOR EACH ROW EXECUTE FUNCTION preserve_restricted_care_purpose();
CREATE TRIGGER restricted_care_role_purpose_guard BEFORE UPDATE ON restricted_care_role_assignments
  FOR EACH ROW EXECUTE FUNCTION preserve_restricted_care_purpose();
REVOKE ALL ON FUNCTION preserve_restricted_care_purpose() FROM PUBLIC;
