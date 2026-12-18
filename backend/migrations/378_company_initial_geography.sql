-- Company operators can record the first operating country when provisioning.
-- Keep the administrator's reviewed first-setup profile authoritative and do
-- not infer a country for existing institutions from their saved time zone.
ALTER TABLE schools ADD COLUMN initial_country_code varchar(2)
  CHECK (initial_country_code ~ '^[A-Z]{2}$');
