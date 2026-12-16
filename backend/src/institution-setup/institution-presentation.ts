import { sql, type Kysely } from "kysely";
import { z } from "zod";
import type { InstitutionPresentation } from "../../../packages/contracts/src/institution-first-setup.js";
import type { Database } from "../database/types.js";
import { canonicalPresentationLocale, institutionEducationMode, institutionTerminology, retainedInstitutionTerminology } from "../common/institution-presentation.contracts.js";
import { retainedStarterTemplate } from "../institution-onboarding/institution-starter-catalogue.js";

const modes = z.array(institutionEducationMode).max(5);
const retainedTerminology = institutionTerminology.strip();

export function approvedInstitutionTerminology(preferences?: InstitutionPresentation) {
  return { ...preferences?.starter_template?.terminology, ...preferences?.terminology };
}

export async function readInstitutionPresentation(db: Kysely<Database>, schoolId: string, memberId?: string, campusId?: string) {
  const { rows: [row] } = await sql<{
    revision: number | null;
    locale: string | null;
    country_code: string | null;
    education_modes: unknown;
    terminology: unknown;
    starter_template: unknown;
    campus_id: string | null;
    campus_revision: number | null;
    campus_format_locale: string | null;
    campus_terminology: unknown;
  }>`SELECT profile.first_setup_revision AS revision,
      profile.first_setup_config->>'locale' AS locale,
      profile.first_setup_config->>'country_code' AS country_code,
      profile.first_setup_config->'education_modes' AS education_modes,
      profile.first_setup_config->'terminology' AS terminology,
      profile.first_setup_config->'starter_template' AS starter_template,
      campus.id AS campus_id, campus.revision AS campus_revision, campus.format_locale AS campus_format_locale,
      campus.terminology AS campus_terminology
    FROM schools school
    LEFT JOIN progressive_onboarding_workspaces profile
      ON profile.school_id=school.id AND profile.first_setup_status='complete'
    LEFT JOIN institution_campuses campus
      ON campus.school_id=school.id AND campus.status='active' AND campus.id=${campusId ?? null}::uuid
    WHERE school.id=${schoolId}::uuid ${memberId ? sql`AND EXISTS(
      SELECT 1 FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=school.id AND membership.user_id=${memberId}::uuid AND membership.is_active
    )` : sql``}`.execute(db);
  if (!row) return undefined;

  const country = row.country_code && /^[A-Z]{2}$/.test(row.country_code) ? row.country_code : null;
  const explicitLocale = canonicalPresentationLocale(row.locale);
  const locale = explicitLocale ?? (country ? `en-${country}` : null);
  const campusLocale = canonicalPresentationLocale(row.campus_format_locale);
  const template = retainedStarterTemplate(row.starter_template);
  const labels = Object.entries(retainedTerminology.safeParse(row.terminology).data ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    startingCountry: country,
    preferences: {
      schema_version: 1,
      school_id: schoolId,
      profile_revision: row.revision,
      locale,
      locale_source: explicitLocale ? "explicit" : country ? "country_default" : "app_default",
      education_modes: modes.safeParse(row.education_modes).data ?? [],
      terminology: Object.fromEntries(labels),
      ...(template ? { starter_template: template } : {}),
      ...(row.campus_id && row.campus_revision !== null ? {
        campus_format: { campus_id: row.campus_id, revision: row.campus_revision, locale: campusLocale ?? locale,
          source: campusLocale ? "campus" : locale ? "institution" : "app_default" },
        campus_terminology: { campus_id: row.campus_id, revision: row.campus_revision,
          overrides: retainedInstitutionTerminology(row.campus_terminology) },
      } : {}),
    } satisfies InstitutionPresentation,
  };
}
