import { ConflictException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { countryCodeForDefaults } from "../common/institution-country.js";
import type { Database } from "../database/types.js";

export async function readFeeRegion(db: Kysely<Database>, schoolId: string) {
  const { rows: [profile] } = await sql<{ country: string | null }>`
    SELECT first_setup_config->>'country_code' AS country
    FROM progressive_onboarding_workspaces
    WHERE school_id=${schoolId}::uuid AND first_setup_status='complete'`.execute(db);

  const country = countryCodeForDefaults(profile?.country);
  return {
    // Older institutions could record INR charges before country setup existed.
    inrChargesAvailable: country === null || country === "IN",
    sandboxCheckoutAvailable: country === "IN",
  };
}

export const INR_CHARGE_UNAVAILABLE = "New INR charges are unavailable for the institution’s configured country.";

export async function assertInrChargeAvailable(db: Kysely<Database>, schoolId: string) {
  if (!(await readFeeRegion(db, schoolId)).inrChargesAvailable) {
    throw new ConflictException({ code: "finance.inr_charge_unavailable", message: INR_CHARGE_UNAVAILABLE });
  }
}
