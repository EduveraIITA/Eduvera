ALTER TABLE class_sections
  ADD COLUMN cohort_kind text NOT NULL DEFAULT 'class',
  ADD COLUMN shift_starts_at time,
  ADD COLUMN shift_ends_at time,
  ADD CONSTRAINT class_sections_cohort_details CHECK (
    (cohort_kind = 'class' AND shift_starts_at IS NULL AND shift_ends_at IS NULL)
    OR (cohort_kind = 'coaching_batch'
      AND ((shift_starts_at IS NULL AND shift_ends_at IS NULL)
        OR (shift_starts_at IS NOT NULL AND shift_ends_at IS NOT NULL
          AND shift_starts_at < shift_ends_at AND shift_ends_at < TIME '24:00'
          AND extract(second FROM shift_starts_at) = 0 AND extract(second FROM shift_ends_at) = 0)))
  );

CREATE FUNCTION academic_class_label(kind text, grade text, section text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT concat_ws(' ', CASE WHEN kind = 'coaching_batch' THEN NULL ELSE 'Class' END,
    nullif(grade, ''), nullif(section, ''));
$$;
