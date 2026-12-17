-- Today can compose periods whose accepted instants overlap a different local day.
CREATE INDEX campus_model_occurrences_operating_window_idx
  ON campus_model_schedule_occurrences USING gist (tstzrange(starts_at, ends_at, '[)'))
  WHERE state='expected' AND claim_kind='exclusive';
