import { isInstitutionCountryCode } from '../../../../packages/contracts/src/institution-geography';
import { Text } from 'react-native';
import type { ProgressiveWorkspace } from '../../../../packages/contracts/src/onboarding';
import type { CalendarWeekStart, InstitutionStarterTemplate } from '../../../../packages/contracts/src/institution-first-setup';
import {
  displayLanguage, displayRegion, educationLevels, educationModes, institutionDefaultLocale, institutionEffectiveLocale, previewWorkspaceDate, terminologyFields,
  terminologyPreview, workspaceLanguages, type InstitutionProfileDraft,
} from '../../lib/institution-first-setup';
import { CountryChoice, TimeZoneChoice } from '../../ui/InstitutionGeographyFields';
import { ChoiceMenu, ControlButton, Disclosure, Facts, LabeledSwitch } from '../../ui/DomainControls';
import { Field, ListGroup } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import { nativeCalendarWeekStart } from '../../lib/native-calendar';

type FieldsProps = {
  draft: InstitutionProfileDraft;
  onChange(next: InstitutionProfileDraft): void;
  disabled: boolean;
};

const deliveryModes = [
  { value: '', label: 'Decide later' },
  { value: 'physical', label: 'On-site' },
  { value: 'online', label: 'Online' },
  { value: 'hybrid', label: 'Hybrid' },
] as const;
const regionExamples: Record<string, string> = {
  AU: 'AU-NSW', BR: 'BR-SP', CA: 'CA-ON', GB: 'GB-ENG', IN: 'IN-MH', JP: 'JP-13', US: 'US-CA',
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function Hint({ children }: { children: string }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 22 }}>{children}</Text>;
}

export function InstitutionContextFields({
  draft, onChange, disabled, campuses, suggestedZone,
}: FieldsProps & { campuses: NonNullable<ProgressiveWorkspace['first_setup_campuses']>; suggestedZone: string }) {
  const campus = campuses.find(site => site.id === draft.campus_id);
  const optionLocale = draft.locale ?? '';
  const defaultLocale = institutionDefaultLocale(draft.country_code);
  const knownCountry = !!draft.country_code && isInstitutionCountryCode(draft.country_code);
  const locales = new Set(workspaceLanguages.map(language => knownCountry ? `${language}-${draft.country_code}` : language));
  if (defaultLocale && optionLocale !== defaultLocale) locales.delete(defaultLocale);
  if (optionLocale) locales.add(optionLocale);
  const localeOptions = [...locales].map(value => ({ value, label: value === defaultLocale ? displayLanguage(value)
    : displayLanguage(value.split('-').filter(token => !/^[A-Z]{2}$/.test(token)).join('-')) }));
  localeOptions.sort((a, b) => a.label.localeCompare(b.label));
  return <>
    <Field label="Institution name" placeholder="e.g. Northfield Learning Centre" value={draft.display_name}
      onChangeText={display_name => onChange({ ...draft, display_name })} maxLength={180} editable={!disabled} autoComplete="organization" />
    <CountryChoice value={draft.country_code ?? ''} onChange={country => {
      onChange({ ...draft, country_code: country || null, subdivision_code: null });
    }} disabled={disabled} label="Country or territory" />
    {draft.country_code && !knownCountry ? <Hint>This saved country code is outside the current list. You can keep it or choose a country or territory.</Hint> : null}
    {knownCountry ? <Disclosure title="Add a state or region"><Field label="State or region code"
      placeholder={regionExamples[draft.country_code ?? ''] ?? `${draft.country_code}-…`}
      value={draft.subdivision_code ?? ''} onChangeText={subdivision_code => onChange({ ...draft, subdivision_code })}
      maxLength={6} editable={!disabled} autoCapitalize="characters" /></Disclosure> : null}
    <ChoiceMenu variant="surface" showLabel label="Regional format" value={optionLocale}
      options={[{ value: '', label: defaultLocale ? `${displayLanguage(defaultLocale)} · suggested` : 'English · default' }, ...localeOptions]} disabled={disabled}
      onChange={locale => onChange({ ...draft, locale: locale || null })} />
    {draft.locale && !draft.locale.startsWith('en') ? <Hint>Your date and number formats use this preference. The app interface stays in English.</Hint> : null}
    {draft.calendar_week_start !== undefined ? <ChoiceMenu variant="surface" showLabel label="Calendar week starts on"
      value={draft.calendar_week_start == null ? '' : String(draft.calendar_week_start)}
      options={[{ value: '', label: `Regional default · ${weekdays[nativeCalendarWeekStart(institutionEffectiveLocale(draft))]}` },
        ...weekdays.map((label, value) => ({ label, value: String(value) }))]} disabled={disabled}
      onChange={value => onChange({ ...draft, calendar_week_start: value === '' ? null : Number(value) as CalendarWeekStart })} /> : null}
    <ChoiceMenu variant="surface" showLabel label="How do you operate?" value={draft.delivery ?? ''} options={deliveryModes}
      disabled={disabled} onChange={value => onChange({ ...draft, delivery: (value || null) as InstitutionProfileDraft['delivery'],
        ...(value === 'online' ? { campus_id: null, confirmed_timezone: null } : {}) })} />
    {draft.delivery !== 'online' && campuses.length > 0 ? <ChoiceMenu variant="surface" showLabel label="First campus" value={draft.campus_id ?? ''}
      options={[{ value: '', label: 'Choose later' }, ...campuses.map(site => ({ value: site.id, label: site.name }))]} disabled={disabled}
      onChange={campus_id => onChange({ ...draft, campus_id: campus_id || null, confirmed_timezone: null })} /> : null}
    {campus ? <>
      <Hint>{`The saved time zone for ${campus.name} is ${campus.timezone}.`}</Hint>
      <LabeledSwitch label="Confirm this campus time zone" value={draft.confirmed_timezone === campus.timezone}
        onChange={value => onChange({ ...draft, confirmed_timezone: value ? campus.timezone : null })} disabled={disabled} />
    </> : <>
      <TimeZoneChoice label={draft.delivery === 'online' ? 'Online scheduling time zone' : 'First operating time zone'}
        value={draft.confirmed_timezone ?? ''} countryCode={draft.country_code ?? ''} disabled={disabled}
        onChange={timezone => onChange({ ...draft, confirmed_timezone: timezone || null })} />
      {suggestedZone && !draft.confirmed_timezone ? <ControlButton alignStart title={`Use ${suggestedZone}`} disabled={disabled}
        onPress={() => onChange({ ...draft, confirmed_timezone: suggestedZone })} /> : null}
      <Hint>You can choose this later. Confirm the local time zone before scheduling or recording dated work.</Hint>
    </>}
  </>;
}

export function InstitutionEducationFields({ draft, onChange, disabled, starter }: FieldsProps & { starter?: InstitutionStarterTemplate | undefined }) {
  const defaults = starter?.terminology ?? terminologyPreview(draft.education_modes, institutionEffectiveLocale(draft));
  const levels = educationLevels.filter(level => draft.education_levels.includes(level.value)
    || level.modes.some(mode => draft.education_modes.includes(mode)));
  return <>
    <ListGroup inset borderless>
      {educationModes.map(mode => <LabeledSwitch key={mode.value} label={mode.label} disabled={disabled}
        value={draft.education_modes.includes(mode.value)} onChange={selected => onChange({
          ...draft,
          education_modes: selected ? [...draft.education_modes, mode.value] : draft.education_modes.filter(value => value !== mode.value),
        })} />)}
    </ListGroup>
    {levels.length ? <Disclosure title="Education levels · optional">
      {levels.map(level => <LabeledSwitch key={level.value} label={level.label} disabled={disabled}
        value={draft.education_levels.includes(level.value)} onChange={selected => onChange({
          ...draft,
          education_levels: selected ? [...draft.education_levels, level.value] : draft.education_levels.filter(value => value !== level.value),
        })} />)}
    </Disclosure> : null}
    <Disclosure title="Use your own terms">{terminologyFields.map(field =>
      <Field key={field.key} label={field.label} placeholder={defaults[field.key]} maxLength={48}
        value={draft.terminology[field.key] ?? ''} onChangeText={value => onChange({ ...draft, terminology: { ...draft.terminology, [field.key]: value } })}
        editable={!disabled} />
    )}</Disclosure>
  </>;
}

export function InstitutionTermsReview({ draft, starter, defaultOpen }: Pick<FieldsProps, 'draft'> & {
  starter?: InstitutionStarterTemplate | undefined; defaultOpen?: boolean | undefined;
}) {
  const defaults = starter?.terminology ?? terminologyPreview(draft.education_modes, institutionEffectiveLocale(draft));
  return <Disclosure title="Your academic terms" defaultOpen={defaultOpen ?? false}>
    {starter ? <Hint>{`${starter.source} · Version ${starter.version}`}</Hint> : null}
    <Facts items={terminologyFields.map(field => ({ label: field.label,
      value: draft.terminology[field.key]?.trim() || defaults[field.key] }))} />
  </Disclosure>;
}

export function InstitutionProfileReview({ draft, academic, campuses, starter }: Pick<FieldsProps, 'draft'> & {
  academic: boolean;
  campuses: NonNullable<ProgressiveWorkspace['first_setup_campuses']>;
  starter?: InstitutionStarterTemplate | undefined;
}) {
  const locale = institutionEffectiveLocale(draft);
  const campus = campuses.find(site => site.id === draft.campus_id);
  return <>
    <Facts items={[
      { label: 'Institution', value: draft.display_name.trim() || 'Your campus' },
      ...(draft.country_code ? [{ label: 'Country or territory', value: [displayRegion(draft.country_code), draft.subdivision_code].filter(Boolean).join(' · ') }] : []),
      ...(draft.delivery ? [{ label: 'Delivery', value: deliveryModes.find(mode => mode.value === draft.delivery)?.label ?? '' }] : []),
      ...(campus ? [{ label: 'Campus', value: campus.name }] : []),
      { label: 'Time zone', value: draft.confirmed_timezone ?? 'Choose before dated work' },
      { label: 'Date style', value: previewWorkspaceDate(locale) },
      ...(draft.calendar_week_start !== undefined ? [{ label: 'Calendar week starts on',
        value: weekdays[nativeCalendarWeekStart(locale, draft.calendar_week_start)]! }] : []),
    ]} />
    {academic || draft.education_modes.length || starter ? <InstitutionTermsReview draft={draft} starter={starter} /> : null}
  </>;
}
