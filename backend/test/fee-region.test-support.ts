import { sql, type Kysely } from "kysely";
import type { Database } from "../src/database/types.js";

export async function setFeeFixtureCountry(db: Kysely<Database>, schoolId: string, ownerId: string, country: string, status = "complete") {
  await sql`INSERT INTO progressive_onboarding_workspaces(school_id,owner_user_id,first_setup_status,first_setup_config)
    VALUES(${schoolId}::uuid,${ownerId}::uuid,${status},jsonb_build_object('country_code',${country}::text))
    ON CONFLICT(school_id) DO UPDATE SET first_setup_status=excluded.first_setup_status,
      first_setup_config=progressive_onboarding_workspaces.first_setup_config || excluded.first_setup_config`.execute(db);
}
