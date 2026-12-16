import { sql, type Kysely } from "kysely";
import { z } from "zod";
import type { InstitutionPresentation } from "../../../packages/contracts/src/institution-first-setup.js";
import type { Database } from "../database/types.js";
import { institutionEducationMode, institutionTerminology } from "../common/institution-presentation.contracts.js";

const modes = z.array(institutionEducationMode).max(5);
const retainedTerminology = institutionTerminology.strip();

export async function readInstitutionPresentation(db: Kysely<Database>, schoolId: string, memberId?: string) {
  const { rows: [row] } = await sql<{
    revision: number | null;
    locale: string | null;
    country_code: string | null;
    education_modes: unknown;
    terminology: unknown;
  }>`SELECT profile.first_setup_revision AS revision,
      profile.first_setup_config->>'locale' AS locale,
      profile.first_setup_config->>'country_code' AS country_code,
      profile.first_setup_config->'education_modes' AS education_modes,
      profile.first_setup_config->'terminology' AS terminology
    FROM schools school
    LEFT JOIN progressive_onboarding_workspaces profile
      ON profile.school_id=school.id AND profile.first_setup_status='complete'
    WHERE school.id=${schoolId}::uuid ${memberId ? sql`AND EXISTS(
      SELECT 1 FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=school.id AND membership.user_id=${memberId}::uuid AND membership.is_active
    )` : sql``}`.execute(db);
  if (!row) return undefined;

  const country = row.country_code && /^[A-Z]{2}$/.test(row.country_code) ? row.country_code : null;
  let explicitLocale: string | undefined;
  try {
    explicitLocale = row.locale ? new Intl.Locale(row.locale).toString() : undefined;
  } catch { /* A retained invalid locale can still use a regional default. */ }
  const labels = Object.entries(retainedTerminology.safeParse(row.terminology).data ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    startingCountry: country,
    preferences: {
      schema_version: 1,
      school_id: schoolId,
      profile_revision: row.revision,
      locale: explicitLocale ?? (country ? `en-${country}` : null),
      locale_source: explicitLocale ? "explicit" : country ? "country_default" : "app_default",
      education_modes: modes.safeParse(row.education_modes).data ?? [],
      terminology: Object.fromEntries(labels),
    } satisfies InstitutionPresentation,
  };
}
