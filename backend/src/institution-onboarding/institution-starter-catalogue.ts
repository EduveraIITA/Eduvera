import { countryCodeForDefaults } from "../common/institution-country.js";
import { z } from "zod";
import type { InstitutionFirstSetupProfile, InstitutionStarterCatalogue, InstitutionStarterTemplate } from "../../../packages/contracts/src/institution-first-setup.js";
import { institutionTerminology } from "../common/institution-presentation.contracts.js";

/** Reviewed starter suggestions. Bump the version when any proposed value changes. */
export const institutionStarterCatalogue: InstitutionStarterCatalogue = {
  version: 1,
  source: "ThatCampus academic starter terms",
  neutral: { learning_group: "Learning group", programme: "Programme", subject: "Subject", teaching_group: "Teaching group",
    academic_period: "Teaching period", home_room: "Default room" },
  education_modes: {
    school: { learning_group: "Class", academic_period: "Term", home_room: "Homeroom" },
    tutoring: { learning_group: "Batch" },
    vocational: { learning_group: "Cohort", programme: "Training programme", subject: "Unit" },
    higher_education: { learning_group: "Cohort", subject: "Course", teaching_group: "Section" },
  },
  higher_education_regions: {
    GB: { subject: "Module", academic_period: "Term" },
    AU: { subject: "Unit" },
    US: { programme: "Program", academic_period: "Term" },
  },
};

export const starterReference = z.strictObject({ id: z.string().regex(/^[a-z0-9_-]{1,48}$/), version: z.int().positive() });
const snapshot = starterReference.extend({ source: z.string().min(1).max(120), terminology: institutionTerminology.required() });

export function retainedStarterTemplate(value: unknown): InstitutionStarterTemplate | undefined {
  return snapshot.safeParse(value).data;
}

export function suggestInstitutionStarter(profile: Pick<InstitutionFirstSetupProfile, "locale" | "country_code" | "education_modes">): InstitutionStarterTemplate {
  const catalogue = institutionStarterCatalogue;
  const country = countryCodeForDefaults(profile.country_code);
  const mode = profile.education_modes.length === 1 ? profile.education_modes[0] : undefined;
  const region = mode === "higher_education"
    ? new Intl.Locale(profile.locale ?? (country ? `en-${country}` : "en")).region : undefined;
  const regional = region ? catalogue.higher_education_regions[region] : undefined;
  return {
    id: mode ? `${mode}${region && regional ? `-${region.toLowerCase()}` : ""}` : "general",
    version: catalogue.version, source: catalogue.source,
    terminology: { ...catalogue.neutral, ...(mode ? catalogue.education_modes[mode] : {}), ...regional },
  };
}
