ALTER TABLE institution_campuses
  ADD COLUMN IF NOT EXISTS format_locale text
    CONSTRAINT institution_campuses_format_locale_length
    CHECK (format_locale IS NULL OR char_length(format_locale) BETWEEN 2 AND 80);
