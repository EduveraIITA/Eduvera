import { ConflictException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { countryCodeForDefaults } from "../common/institution-country.js";
import type { Database } from "../database/types.js";

export async function readFeeRegion(db: Kysely<Database>, schoolId: string) {
  const { rows: [profile] } = await sql<{ country: string | null; initial_country: string | null; reviewed: boolean }>`
    SELECT setup.first_setup_config->>'country_code' AS country,
      school.initial_country_code AS initial_country, setup.school_id IS NOT NULL AS reviewed
    FROM schools school
    LEFT JOIN progressive_onboarding_workspaces setup ON setup.school_id=school.id AND setup.first_setup_status='complete'
    WHERE school.id=${schoolId}::uuid`.execute(db);
  const reviewedCountry = countryCodeForDefaults(profile?.country);
  // Company provisioning may already establish a foreign operating country
  // before the administrator enters settings. An empty later review does not
  // convert that known foreign origin into a legacy INR institution.
  const initialCountry = countryCodeForDefaults(profile?.initial_country);
  const country = reviewedCountry ?? initialCountry;
  return {
    inrChargesAvailable: country === null || country === "IN",
    sandboxCheckoutAvailable: profile?.reviewed === true && reviewedCountry === "IN",
  };
}

export const INR_CHARGE_UNAVAILABLE = "New INR charges are unavailable for the institution’s configured country.";

export async function assertInrChargeAvailable(db: Kysely<Database>, schoolId: string) {
  if (!(await readFeeRegion(db, schoolId)).inrChargesAvailable) {
    throw new ConflictException({ code: "finance.inr_charge_unavailable", message: INR_CHARGE_UNAVAILABLE });
  }
}
