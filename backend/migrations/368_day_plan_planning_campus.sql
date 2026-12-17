-- A one-day site for an otherwise unplaced class. Existing plans keep their clock rules.
ALTER TABLE day_plans
  ADD COLUMN planning_campus_id uuid,
  ADD CONSTRAINT day_plans_planning_campus_fk
    FOREIGN KEY (planning_campus_id,school_id) REFERENCES institution_campuses(id,school_id);
