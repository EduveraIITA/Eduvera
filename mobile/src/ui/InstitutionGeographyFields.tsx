import { workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { useMemo } from 'react';
import {
  institutionCountryCodes,
  institutionCountryName,
  institutionCountryTimeZones,
  isInstitutionTimeZone,
} from '../../../packages/contracts/src/institution-geography';
import { ChoiceMenu } from './DomainControls';

interface GeographyChoiceProps {
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  label?: string;
}

const countrySearchAliases: Readonly<Record<string, readonly string[]>> = {
  GB: ['UK', 'Britain'],
};

export function CountryChoice({ value, onChange, disabled, label = 'Country or territory', locale = 'en' }:
  GeographyChoiceProps & { locale?: string }) {
  const options = useMemo(() => {
    const countryOption = (code: string) => ({
      value: code, label: institutionCountryName(code, locale), searchTerms: [code, ...(countrySearchAliases[code] ?? [])],
    });
    const countries = institutionCountryCodes.map(countryOption);
    if (value && !institutionCountryCodes.includes(value)) countries.push(countryOption(value));
    let compare: Intl.Collator;
    try { compare = new Intl.Collator(locale); } catch { compare = new Intl.Collator('en'); }
    return [{ value: '', label: 'Choose later' }, ...countries.sort((left, right) => compare.compare(left.label, right.label))];
  }, [locale, value]);
  return <ChoiceMenu label={label} showLabel wrapSelectedLabel variant="surface" value={value} options={options} onChange={onChange} disabled={disabled} />;
}

function zoneLabel(zone: string) {
  zone = workspaceTimeZoneLabel(zone);
  if (zone === 'UTC') return 'UTC';
  const [area, ...city] = zone.replaceAll('_', ' ').split('/');
  return city.length ? `${city.join(' / ')} · ${area}` : zone;
}

const allZones = [...new Set(['UTC', ...institutionCountryCodes.flatMap(institutionCountryTimeZones)])]
  .filter(isInstitutionTimeZone)
  .sort((left, right) => zoneLabel(left).localeCompare(zoneLabel(right)));

export function TimeZoneChoice({ value, onChange, disabled, label = 'Time zone', countryCode = '' }:
  GeographyChoiceProps & { countryCode?: string }) {
  const options = useMemo(() => {
    const suggested = institutionCountryTimeZones(countryCode).filter(isInstitutionTimeZone);
    const ordered = new Set([...suggested, ...(value ? [value] : []), ...allZones]);
    return [
      { value: '', label: 'Choose time zone' },
      ...Array.from(ordered, zone => ({
        value: zone,
        label: zoneLabel(zone),
        accessibilityLabel: zone,
        searchTerms: [zone],
      })),
    ];
  }, [countryCode, value]);
  return <ChoiceMenu label={label} showLabel wrapSelectedLabel variant="surface" value={value} options={options} onChange={onChange} disabled={disabled} />;
}
