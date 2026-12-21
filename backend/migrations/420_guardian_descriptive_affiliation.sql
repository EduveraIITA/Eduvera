-- A descriptive directory connection is not a guardian relationship, consent,
-- enrollment, an app account, or authority to sign for another person.
ALTER TABLE person_affiliations DROP CONSTRAINT person_affiliations_affiliation_check;
ALTER TABLE person_affiliations ADD CONSTRAINT person_affiliations_affiliation_check
  CHECK(affiliation IN ('learner','worker','guardian','contractor','visitor','other'));
