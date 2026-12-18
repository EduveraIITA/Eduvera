import { countryCodeForDefaults } from "../common/institution-country.js";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import type { AcademicPresentation, InstitutionPresentation, InstitutionTerminology } from "../../../packages/contracts/src/institution-first-setup.js";
import type { Database } from "../database/types.js";
import { canonicalPresentationLocale, institutionCalendarWeekStart, institutionEducationMode, institutionTerminology, retainedInstitutionTerminology } from "../common/institution-presentation.contracts.js";
import { retainedStarterTemplate } from "../institution-onboarding/institution-starter-catalogue.js";

const modes = z.array(institutionEducationMode).max(5);
const retainedTerminology = institutionTerminology.strip();

export function approvedInstitutionTerminology(preferences?: InstitutionPresentation) {
  return { ...preferences?.starter_template?.terminology, ...preferences?.terminology };
}

export async function readInstitutionPresentation(db: Kysely<Database>, schoolId: string, memberId?: string, campusId?: string, programmeId?: string) {
  const { rows: [row] } = await sql<{
    revision: number | null;
    locale: string | null;
    calendar_week_start: unknown;
    country_code: string | null;
    education_modes: unknown;
    terminology: unknown;
    starter_template: unknown;
    campus_id: string | null;
    campus_revision: number | null;
    campus_format_locale: string | null;
    campus_terminology: unknown;
    programme_format_locale: string | null;
    programme_terminology: unknown;
  }>`SELECT profile.first_setup_revision AS revision,
      profile.first_setup_config->>'locale' AS locale,
      profile.first_setup_config->'calendar_week_start' AS calendar_week_start,
      CASE WHEN profile.school_id IS NOT NULL THEN profile.first_setup_config->>'country_code' ELSE school.initial_country_code END AS country_code,
      profile.first_setup_config->'education_modes' AS education_modes,
      profile.first_setup_config->'terminology' AS terminology,
      profile.first_setup_config->'starter_template' AS starter_template,
      campus.id AS campus_id, campus.revision AS campus_revision, campus.format_locale AS campus_format_locale,
      campus.terminology AS campus_terminology,
      programme.format_locale AS programme_format_locale,programme.terminology AS programme_terminology
    FROM schools school
    LEFT JOIN progressive_onboarding_workspaces profile
      ON profile.school_id=school.id AND profile.first_setup_status='complete'
    LEFT JOIN institution_campuses campus
      ON campus.school_id=school.id AND campus.status='active' AND campus.id=${campusId ?? null}::uuid
    LEFT JOIN academic_programmes programme
      ON programme.school_id=school.id AND programme.id=${programmeId ?? null}::uuid
    WHERE school.id=${schoolId}::uuid ${memberId ? sql`AND EXISTS(
      SELECT 1 FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=school.id AND membership.user_id=${memberId}::uuid AND membership.is_active
    )` : sql``}`.execute(db);
  if (!row) return undefined;

  const country = countryCodeForDefaults(row.country_code);
  const explicitLocale = canonicalPresentationLocale(row.locale);
  const locale = explicitLocale ?? (country ? `en-${country}` : null);
  const campusLocale = canonicalPresentationLocale(row.campus_format_locale);
  const template = retainedStarterTemplate(row.starter_template);
  const labels = Object.entries(retainedTerminology.safeParse(row.terminology).data ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    startingCountry: country,
    programmeLocale: canonicalPresentationLocale(row.programme_format_locale),
    programmeTerms: retainedInstitutionTerminology(row.programme_terminology),
    preferences: {
      schema_version: 1,
      school_id: schoolId,
      profile_revision: row.revision,
      locale,
      calendar_week_start: institutionCalendarWeekStart.safeParse(row.calendar_week_start).data ?? null,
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

/** Called after the course or plan owner has resolved and authorized the saved context. */
export async function readAcademicPresentation(
  db: Kysely<Database>, schoolId: string, context: { programmeId?: string | null; campusId?: string | null },
) {
  const result = await readInstitutionPresentation(db, schoolId, undefined, context.campusId ?? undefined, context.programmeId ?? undefined);
  if (!result) return undefined;
  const { preferences, programmeLocale, programmeTerms } = result;
  const campusTerms = preferences.campus_terminology?.overrides ?? {};
  const campusLocale = preferences.campus_format?.source === 'campus' ? preferences.campus_format.locale : null;
  const vocabularyConflicts = (Object.keys(programmeTerms) as Array<keyof InstitutionTerminology>)
    .filter(key => campusTerms[key] !== undefined && campusTerms[key] !== programmeTerms[key]);
  const institutionTerminology = approvedInstitutionTerminology(preferences);
  const presentation: AcademicPresentation = {
    terminology: { ...institutionTerminology, ...campusTerms, ...programmeTerms },
    vocabulary_conflicts: vocabularyConflicts,
    locale: campusLocale ?? programmeLocale ?? preferences.locale,
    locale_source: campusLocale ? 'campus' : programmeLocale ? 'programme' : preferences.locale ? 'institution' : 'app_default',
    format_conflict: !!campusLocale && !!programmeLocale && campusLocale !== programmeLocale,
  };
  return { institutionTerminology, presentation };
}
