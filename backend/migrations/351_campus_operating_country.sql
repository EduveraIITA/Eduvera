-- A campus may occupy another country than the institution's initial workspace.
-- Existing campuses keep their known zone and address and have no inferred country.
ALTER TABLE institution_campuses
  ADD COLUMN country_code varchar(2),
  ADD CONSTRAINT institution_campuses_country_code_shape
    CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$');
