-- Arranged parties and their individually observed visitors keep their own evidence.
ALTER TABLE gate_visitors ADD COLUMN visit_id uuid;
ALTER TABLE gate_visitors ADD CONSTRAINT gate_visitors_arranged_visit_fk
  FOREIGN KEY(school_id,visit_id) REFERENCES gate_visit_arrangements(school_id,id) ON DELETE RESTRICT;
CREATE INDEX gate_visitors_arranged_visit_idx ON gate_visitors(school_id,visit_id) WHERE visit_id IS NOT NULL;
