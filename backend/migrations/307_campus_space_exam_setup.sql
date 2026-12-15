ALTER TABLE campus_spaces
  ADD COLUMN exam_capacity integer,
  ADD COLUMN av_notes varchar(500),
  ADD CONSTRAINT campus_spaces_exam_capacity_check CHECK (
    exam_capacity IS NULL OR (
      exam_capacity BETWEEN 1 AND 100000 AND (capacity IS NULL OR exam_capacity <= capacity)
    )
  );
