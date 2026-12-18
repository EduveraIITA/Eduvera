import { sameTimezone } from "../common/time-zone.js";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import type { FirstSetupCampus, InstitutionFirstSetup, InstitutionFirstSetupProfile,
  InstitutionFirstSetupResume } from "../../../packages/contracts/src/institution-first-setup.js";
import { onboardingTimezone } from "./progressive-onboarding.contracts.js";
import { institutionCalendarWeekStart, institutionEducationMode, institutionTerminology } from "../common/institution-presentation.contracts.js";
import { retainedStarterTemplate, starterReference } from "./institution-starter-catalogue.js";

type FirstSetupStatus = InstitutionFirstSetup["status"];
export interface FirstSetupSource {
  school_id: string;
  onboarding_model: string;
  provisioned_for_account_id: string | null;
  first_setup_status: FirstSetupStatus | null;
  status: "purpose_required" | "ready" | null;
}

const locale = z.string().trim().min(2).max(48).transform((value, ctx) => {
  try { return new Intl.Locale(value).toString(); }
  catch { ctx.addIssue({ code: "custom", message: "Choose a valid language and regional format." }); return z.NEVER; }
});
const namedZone = onboardingTimezone.refine(value => !/^[+-]/.test(value), "Choose a named time zone.");
const educationLevels = z.enum(["early_years", "primary", "lower_secondary", "upper_secondary", "post_secondary",
  "undergraduate", "postgraduate", "continuing_education", "other"]);
const firstSetupValues = z.strictObject({
  display_name: z.string().trim().min(2).max(180).refine(value => !Array.from(value).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; })).optional(),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable(),
  subdivision_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/).nullable(),
  locale: locale.nullable(),
  calendar_week_start: institutionCalendarWeekStart.nullable().optional(),
  delivery: z.enum(["physical", "online", "hybrid"]).nullable(),
  campus_id: z.uuid().nullable(),
  confirmed_timezone: namedZone.nullable(),
  education_modes: z.array(institutionEducationMode).max(5).refine(values => values.length === new Set(values).size),
  education_levels: z.array(educationLevels).max(9).refine(values => values.length === new Set(values).size),
  terminology: institutionTerminology,
}).superRefine((profile, ctx) => {
  if (profile.subdivision_code && !profile.subdivision_code.startsWith(`${profile.country_code}-`)) {
    ctx.addIssue({ code: "custom", path: ["subdivision_code"], message: "Choose a region in the selected country." });
  }
});

export const firstSetupWrite = z.strictObject({
  request_id: z.uuid(),
  workspace_id: z.uuid(),
  expected_revision: z.int().min(0).max(2_147_483_646),
  action: z.enum(["save_draft", "complete", "skip"]),
  profile: firstSetupValues,
  starter_template: starterReference.optional(),
});
export type FirstSetupWrite = z.infer<typeof firstSetupWrite>;
export type RetainedFirstSetupValues = InstitutionFirstSetupProfile & { display_name?: string | undefined; starter_template?: unknown };

export function canOfferFirstSetup(user: AuthUser, row: FirstSetupSource, eligible: boolean) {
  return eligible && user.is_active && user.id === row.provisioned_for_account_id
    && user.active_school_id === row.school_id && row.onboarding_model === "progressive_private"
    && (row.first_setup_status === "not_started" || row.first_setup_status === "draft");
}

export function firstSetupResume(user: AuthUser, row: FirstSetupSource | undefined, eligible: boolean): InstitutionFirstSetupResume | null {
  return row?.status === "ready" && canOfferFirstSetup(user, row, eligible)
    ? { kind: "institution_first_setup", path: "/onboarding/start?step=profile", actor_user_id: user.id,
      school_id: row.school_id, requires_recheck: true }
    : null;
}

const emptyFirstSetup: InstitutionFirstSetupProfile = {
  country_code: null, subdivision_code: null, locale: null, delivery: null, campus_id: null,
  confirmed_timezone: null, education_modes: [], education_levels: [], terminology: {},
};

export function firstSetupView(user: AuthUser, row: FirstSetupSource & {
  first_setup_revision: number | null; first_setup_config: RetainedFirstSetupValues | null; timezone: string; initial_country_code?: string | null;
}, campuses: FirstSetupCampus[], eligible: boolean): InstitutionFirstSetup {
  const { display_name, starter_template, ...profile } = { ...emptyFirstSetup, country_code: row.initial_country_code ?? null, ...row.first_setup_config };
  const template = retainedStarterTemplate(starter_template);
  const campus = campuses.find(item => item.id === profile.campus_id);
  const currentZone = profile.campus_id ? campus?.timezone
    : profile.delivery === "online" ? profile.confirmed_timezone : row.timezone;
  return { ...profile, calendar_week_start: institutionCalendarWeekStart.safeParse(profile.calendar_week_start).data ?? null,
    ...(template ? { starter_template: template } : {}), revision: row.first_setup_revision ?? 0,
    status: row.first_setup_status ?? "skipped",
    draft_display_name: row.first_setup_status === "draft" ? display_name ?? null : null,
    offer_onboarding: canOfferFirstSetup(user, row, eligible),
    clock_confirmed: row.first_setup_status === "complete" && !!profile.confirmed_timezone
      && !!currentZone && sameTimezone(currentZone, profile.confirmed_timezone),
  };
}
