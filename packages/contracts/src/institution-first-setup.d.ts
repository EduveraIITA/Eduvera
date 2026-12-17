export type EducationMode = 'school' | 'higher_education' | 'tutoring' | 'vocational' | 'other';
export type EducationLevel = 'early_years' | 'primary' | 'lower_secondary' | 'upper_secondary' | 'post_secondary'
  | 'undergraduate' | 'postgraduate' | 'continuing_education' | 'other';
export type InstitutionTerminology = Partial<Record<'learning_group' | 'programme' | 'subject' | 'teaching_group'
  | 'academic_period' | 'home_room', string>>;
export interface StarterTemplateReference { id: string; version: number }
export interface InstitutionStarterTemplate extends StarterTemplateReference {
  source: string;
  terminology: Required<InstitutionTerminology>;
}
export interface InstitutionStarterCatalogue {
  version: number;
  source: string;
  neutral: Required<InstitutionTerminology>;
  education_modes: Partial<Record<EducationMode, InstitutionTerminology>>;
  higher_education_regions: Record<string, InstitutionTerminology>;
}
export type InstitutionDelivery = 'physical' | 'online' | 'hybrid';
/** Gregorian weekday index, Sunday = 0. Null follows the regional format. */
export type CalendarWeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export interface InstitutionFirstSetupProfile {
  country_code: string | null;
  subdivision_code: string | null;
  locale: string | null;
  calendar_week_start?: CalendarWeekStart | null;
  delivery: InstitutionDelivery | null;
  campus_id: string | null;
  confirmed_timezone: string | null;
  education_modes: EducationMode[];
  education_levels: EducationLevel[];
  terminology: InstitutionTerminology;
}
export interface InstitutionFirstSetup extends InstitutionFirstSetupProfile {
  starter_template?: InstitutionStarterTemplate;
  revision: number;
  status: 'not_started' | 'draft' | 'complete' | 'skipped';
  offer_onboarding: boolean;
  clock_confirmed: boolean;
  draft_display_name: string | null;
}

/** Institution-level presentation available to current members. */
/** Current display choices for an already-authorized course or a dated plan. */
export interface AcademicPresentation {
  terminology: InstitutionTerminology;
  vocabulary_conflicts: Array<keyof InstitutionTerminology>;
  locale: string | null;
  locale_source: 'campus' | 'programme' | 'institution' | 'app_default';
  format_conflict: boolean;
}

export interface InstitutionPresentation {
  schema_version: 1;
  school_id: string;
  profile_revision: number | null;
  locale: string | null;
  calendar_week_start?: CalendarWeekStart | null;
  locale_source: 'explicit' | 'country_default' | 'app_default';
  education_modes: EducationMode[];
  terminology: InstitutionTerminology;
  starter_template?: InstitutionStarterTemplate;
  campus_format?: { campus_id: string; revision: number; locale: string | null; source: 'campus' | 'institution' | 'app_default' };
  campus_terminology?: { campus_id: string; revision: number; overrides: InstitutionTerminology };
}
export interface SaveInstitutionFirstSetup {
  request_id: string;
  workspace_id: string;
  expected_revision: number;
  action: 'save_draft' | 'complete' | 'skip';
  profile: InstitutionFirstSetupProfile & { display_name?: string };
  starter_template?: StarterTemplateReference;
}
export interface FirstSetupCampus { id: string; name: string; timezone: string; campus_type: string; is_primary: boolean }
export interface InstitutionFirstSetupResume {
  kind: 'institution_first_setup';
  path: '/onboarding/start?step=profile';
  actor_user_id: string;
  school_id: string;
  requires_recheck: true;
}
