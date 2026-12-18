import { institutionCountryName, isInstitutionCountryCode } from '../../../packages/contracts/src/institution-geography';
import type { EducationLevel, EducationMode, InstitutionFirstSetup, InstitutionTerminology, ProgressiveWorkspace, SaveInstitutionFirstSetup } from '../../../packages/contracts/src/onboarding';
import type { InstitutionStarterCatalogue, InstitutionStarterTemplate } from '../../../packages/contracts/src/institution-first-setup';

export const institutionProfileSource = '/api/v1/onboarding/workspace/';
export const institutionProfileEndpoint = '/api/v1/onboarding/workspace-profile/';
export const institutionProfileStart = '/onboarding/start?step=profile';
export const institutionSettings = '/more/setup/institution?view=settings';

export const educationModes: ReadonlyArray<{ value: EducationMode; label: string }> = [
  { value: 'school', label: 'School' },
  { value: 'higher_education', label: 'College or university' },
  { value: 'tutoring', label: 'Tutoring or test prep' },
  { value: 'vocational', label: 'Vocational or professional training' },
  { value: 'other', label: 'Other' },
];

export const educationLevels: ReadonlyArray<{ value: EducationLevel; label: string; modes: readonly EducationMode[] }> = [
  { value: 'early_years', label: 'Early years', modes: ['school', 'tutoring'] },
  { value: 'primary', label: 'Primary', modes: ['school', 'tutoring'] },
  { value: 'lower_secondary', label: 'Lower secondary', modes: ['school', 'tutoring'] },
  { value: 'upper_secondary', label: 'Upper secondary', modes: ['school', 'tutoring', 'vocational'] },
  { value: 'post_secondary', label: 'Post-secondary', modes: ['higher_education', 'vocational', 'tutoring'] },
  { value: 'undergraduate', label: 'Undergraduate', modes: ['higher_education', 'tutoring'] },
  { value: 'postgraduate', label: 'Postgraduate', modes: ['higher_education', 'tutoring'] },
  { value: 'continuing_education', label: 'Adult or continuing education', modes: ['higher_education', 'tutoring', 'vocational'] },
  { value: 'other', label: 'Other level', modes: ['other'] },
];

export const terminologyFields = [
  { key: 'learning_group', label: 'Learner group' },
  { key: 'programme', label: 'Programme of study' },
  { key: 'subject', label: 'Subject or module' },
  { key: 'teaching_group', label: 'Teaching group' },
  { key: 'academic_period', label: 'Teaching period' },
  { key: 'home_room', label: 'Default room' },
] as const;

export function terminologyOverrides(value: InstitutionTerminology): InstitutionTerminology {
  return Object.fromEntries(terminologyFields.flatMap(({ key }) => {
    const label = value[key]?.trim();
    return label ? [[key, label]] : [];
  }));
}

export function validTerminologyOverrides(value: unknown): value is InstitutionTerminology {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([key, label]) =>
    terminologyFields.some(field => field.key === key) && typeof label === 'string' && label === label.trim()
    && label.length > 0 && label.length <= 48 && !/[\x00-\x1F\x7F]/.test(label));
}

export type InstitutionProfileDraft = Omit<SaveInstitutionFirstSetup['profile'], 'display_name'> & { display_name: string };

export function profileDraft(workspace: NonNullable<ProgressiveWorkspace['workspace']>, saved: InstitutionFirstSetup): InstitutionProfileDraft {
  return {
    display_name: saved.draft_display_name ?? (workspace.profile_named ? workspace.display_name : ''),
    country_code: saved.country_code, subdivision_code: saved.subdivision_code, locale: saved.locale,
    ...(saved.calendar_week_start !== undefined ? { calendar_week_start: saved.calendar_week_start } : {}),
    delivery: saved.delivery, campus_id: saved.campus_id,
    confirmed_timezone: saved.clock_confirmed || saved.status === 'draft' ? saved.confirmed_timezone : null,
    education_modes: saved.education_modes, education_levels: saved.education_levels, terminology: saved.terminology,
  };
}

export function institutionStartDestination(workspace: ProgressiveWorkspace) {
  if (workspace.guidance === 'whole_campus') return '/more/setup/whole-campus';
  return workspace.goals.primary
    ? `/more/setup/capabilities?task=${encodeURIComponent(workspace.goals.primary)}` : '/more/setup/capabilities';
}

export function firstSetupIsAcademic(workspace: ProgressiveWorkspace) {
  return workspace.goals.selected.some(goal => ['attendance', 'timetable', 'assignments', 'examinations', 'performance'].includes(goal));
}

/** Compatibility defaults for workspaces and servers with no adopted starter snapshot. */
export function terminologyPreview(modes: readonly EducationMode[], locale: string | null): Required<InstitutionTerminology> {
  const base = { learning_group: 'Learning group', programme: 'Programme', subject: 'Subject', teaching_group: 'Teaching group', academic_period: 'Teaching period', home_room: 'Default room' };
  const region = locale?.split('-').slice(1).find(part => /^[A-Z]{2}$/.test(part));
  if (modes.length !== 1) return base;
  if (modes.includes('school')) return { ...base, learning_group: 'Class', academic_period: 'Term', home_room: 'Homeroom' };
  if (modes.includes('tutoring')) return { ...base, learning_group: 'Batch', subject: 'Subject' };
  if (modes.includes('vocational')) return { ...base, learning_group: 'Cohort', programme: 'Training programme', subject: 'Unit' };
  if (modes.includes('higher_education')) return {
    ...base, learning_group: 'Cohort', programme: region === 'US' ? 'Program' : 'Programme',
    subject: region === 'GB' ? 'Module' : region === 'AU' ? 'Unit' : 'Course', teaching_group: 'Section',
    academic_period: region === 'GB' || region === 'US' ? 'Term' : 'Teaching period',
  };
  return base;
}

export function suggestedInstitutionStarter(draft: InstitutionProfileDraft, catalogue: InstitutionStarterCatalogue | undefined): InstitutionStarterTemplate | undefined {
  if (!catalogue) return undefined;
  const mode = draft.education_modes.length === 1 ? draft.education_modes[0] : undefined;
  const region = mode === 'higher_education'
    ? institutionEffectiveLocale(draft)?.split('-').slice(1).find(part => /^[A-Z]{2}$/.test(part)) : undefined;
  const regional = region ? catalogue.higher_education_regions[region] : undefined;
  return {
    id: mode ? `${mode}${region && regional ? `-${region.toLowerCase()}` : ''}` : 'general',
    version: catalogue.version, source: catalogue.source,
    terminology: { ...catalogue.neutral, ...(mode ? catalogue.education_modes[mode] : {}), ...regional },
  };
}

const workspaceLanguageNames: Readonly<Record<string, string>> = {
  ar: 'Arabic', bn: 'Bangla', bs: 'Bosnian', ca: 'Catalan', cs: 'Czech', da: 'Danish',
  de: 'German', el: 'Greek', en: 'English', es: 'Spanish', fa: 'Persian', fi: 'Finnish',
  fil: 'Filipino', fr: 'French', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian',
  hu: 'Hungarian', id: 'Indonesian', it: 'Italian', ja: 'Japanese', kn: 'Kannada', ko: 'Korean',
  lt: 'Lithuanian', ml: 'Malayalam', mr: 'Marathi', ms: 'Malay', ne: 'Nepali', nl: 'Dutch',
  no: 'Norwegian', pa: 'Punjabi', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian',
  si: 'Sinhala', sk: 'Slovak', sr: 'Serbian', sv: 'Swedish', sw: 'Swahili', ta: 'Tamil',
  te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese',
  zh: 'Chinese', 'zh-Hant': 'Traditional Chinese',
};

export const workspaceLanguages = Object.keys(workspaceLanguageNames);

export function displayLanguage(locale: string) {
  try {
    const label = new Intl.DisplayNames('en', { type: 'language', fallback: 'none', languageDisplay: 'standard' }).of(locale);
    if (label) return label;
  } catch { /* Some native runtimes have date formatting but no display names. */ }
  const parts = locale.toLowerCase().split('-');
  const [base, ...qualifiers] = parts;
  if (!base) return locale;
  const script = qualifiers.find(part => /^[a-z]{4}$/.test(part));
  const region = qualifiers.find(part => /^[a-z]{2}$/.test(part))?.toUpperCase();
  const language = script ? `${base}-${script.charAt(0).toUpperCase()}${script.slice(1)}` : base;
  const label = workspaceLanguageNames[language] ?? workspaceLanguageNames[base];
  if (!label) return locale;
  return region ? `${label} (${institutionCountryName(region)})` : label;
}

/** Format preferences are independent of the institution's country. */
export function institutionFormatOptions(country: string | null, selected: string | null) {
  const knownCountry = !!country && isInstitutionCountryCode(country);
  const suggested = institutionDefaultLocale(country);
  const locales = new Set([...workspaceLanguages.map(language => knownCountry ? `${language}-${country}` : language), 'en-AU', 'en-CA', 'en-GB', 'en-IN', 'en-US']);
  if (suggested && selected !== suggested) locales.delete(suggested);
  if (selected) locales.add(selected);
  return [...locales].map(value => ({ value, label: displayLanguage(value) })).sort((a, b) => a.label.localeCompare(b.label));
}

export function displayRegion(country: string) {
  return institutionCountryName(country);
}

export function institutionDefaultLocale(country: string | null) {
  return country && isInstitutionCountryCode(country) ? `en-${country}` : null;
}

export function institutionEffectiveLocale(profile: Pick<InstitutionProfileDraft, 'country_code' | 'locale'>) {
  return profile.locale ?? institutionDefaultLocale(profile.country_code);
}

export function previewWorkspaceDate(locale: string | null) {
  try {
    return new Intl.DateTimeFormat(locale ?? 'en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date('2026-12-17T12:00:00Z'));
  } catch { return '17 Dec 2026'; }
}

export function institutionProfileInput(draft: InstitutionProfileDraft, acceptDefaults = false): SaveInstitutionFirstSetup['profile'] {
  const { display_name, ...profile } = draft;
  const name = display_name.trim();
  if (name.length === 1) throw new Error('Use at least two characters for the institution name, or leave it blank.');
  const subdivision_code = profile.subdivision_code?.trim().toUpperCase() || null;
  if (subdivision_code && (!/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(subdivision_code) || !subdivision_code.startsWith(`${profile.country_code}-`))) {
    throw new Error('Enter a region code that starts with the selected country code.');
  }
  return {
    ...profile, ...(name ? { display_name: name } : {}),
    subdivision_code,
    locale: acceptDefaults ? institutionEffectiveLocale(profile) : profile.locale,
    terminology: Object.fromEntries(Object.entries(profile.terminology).map(([key, label]) => [key, label.trim()]).filter(([, label]) => label)),
  };
}

export function confirmsInstitutionProfile(workspace: ProgressiveWorkspace, request: SaveInstitutionFirstSetup) {
  const saved = workspace.first_setup;
  const receipt = workspace.first_setup_receipt;
  if (workspace.workspace?.id !== request.workspace_id || !saved || saved.revision !== request.expected_revision + 1
    || receipt?.request_id !== request.request_id || receipt.revision !== saved.revision) return false;
  if (request.action === 'skip') return saved.status === 'skipped';
  const { profile } = request;
  if (saved.status !== (request.action === 'save_draft' ? 'draft' : 'complete')
    || profile.display_name && (request.action === 'save_draft' ? saved.draft_display_name : workspace.workspace.display_name) !== profile.display_name) return false;
  if (request.starter_template && (saved.starter_template?.id !== request.starter_template.id
    || saved.starter_template.version !== request.starter_template.version)) return false;
  const equalSet = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every(value => right.includes(value));
  return (['country_code', 'subdivision_code', 'locale', 'delivery', 'campus_id', 'confirmed_timezone'] as const)
    .every(key => saved[key] === profile[key])
    && (profile.calendar_week_start === undefined || saved.calendar_week_start === profile.calendar_week_start)
    && equalSet(saved.education_modes, profile.education_modes)
    && equalSet(saved.education_levels, profile.education_levels)
    && equalSet(Object.keys(saved.terminology), Object.keys(profile.terminology))
    && terminologyFields.every(({ key }) => saved.terminology[key] === profile.terminology[key]);
}
