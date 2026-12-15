ALTER TABLE resource_loans
  ADD COLUMN accommodation_stay_id uuid,
  ADD COLUMN accommodation_stay_revision integer,
  ADD CONSTRAINT resource_loans_accommodation_issue_source
    FOREIGN KEY (accommodation_stay_id, school_id, accommodation_stay_revision)
    REFERENCES accommodation_receipts(stay_id, school_id, revision),
  ADD CONSTRAINT resource_loans_complete_accommodation_source
    CHECK ((accommodation_stay_id IS NULL) = (accommodation_stay_revision IS NULL));

CREATE INDEX resource_loans_accommodation_issue_idx
  ON resource_loans(school_id, accommodation_stay_id, id)
  WHERE accommodation_stay_id IS NOT NULL;
