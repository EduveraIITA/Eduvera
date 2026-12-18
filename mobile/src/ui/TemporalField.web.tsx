import { createElement, useState } from 'react';
import { Text, View } from 'react-native';
import { browserCalendarDay, browserLocalDateTime, browserLocalDateTimeIso, browserLocalMinute, campusTimeResolution } from '../lib/browser-temporal';
import { ChoiceMenu, type ControlOption } from './DomainControls';
import { useTheme } from './theme';
import type { TemporalFieldProps } from './TemporalField.types';
export function TemporalField({ label, mode, value, onChange, disabled, minimumDate, maximumDate, rowLabel, timeZone, precision, allowClear, resolveRepeatedTimes, onEditingChange, variant, locale, onValidityChange }: TemporalFieldProps) {
  const { colors, dark } = useTheme(), [invalid, setInvalid] = useState(false), [invalidValue, setInvalidValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [repeated, setRepeated] = useState<{ zone: string; wallTime: string; options: ControlOption[] } | null>(null);
  const zone = mode === 'datetime' ? timeZone : undefined;
  const minute = mode === 'datetime' && precision === 'minute';
  const inputValue = mode === 'date' ? value : value ? (minute ? browserLocalMinute(value, zone) : browserLocalDateTime(value, zone)) : zone ? invalidValue : '';
  const activeRepeat = zone && repeated?.zone === zone &&
    (repeated.wallTime === inputValue || repeated.options.some(option => option.value === value)) ? repeated : null;
  const choices = activeRepeat ? campusTimeResolution(activeRepeat.wallTime, activeRepeat.zone, minimumDate, maximumDate).choices : [];
  const min = minimumDate && (mode === 'date' ? browserLocalDateTime(minimumDate).slice(0, 10)
    : minute ? browserLocalMinute(minimumDate, zone, true) : browserLocalDateTime(minimumDate, zone));
  const max = maximumDate && (mode === 'date' ? browserLocalDateTime(maximumDate).slice(0, 10)
    : minute ? browserLocalMinute(maximumDate, zone) : browserLocalDateTime(maximumDate, zone));
  return <View style={{ gap: 6 }}><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{rowLabel ?? label}</Text>{createElement('input', {
    type: mode === 'date' ? 'date' : 'datetime-local', lang: locale ?? undefined, 'aria-label': label, value: inputValue, disabled,
    onFocus: () => { if (variant === 'surface') setFocused(true); onEditingChange?.(true); },
    onBlur: () => { if (variant === 'surface') setFocused(false); onEditingChange?.(false); },
    step: mode === 'date' ? undefined : minute ? 60 : '.001', min, max,
    onChange: (event: { target: { value: string; validity?: Pick<ValidityState, 'badInput'> } }) => {
      const selected = event.target.value;
      if (allowClear && !selected && !event.target.validity?.badInput) {
        setInvalid(false);
        setInvalidValue('');
        setRepeated(null);
        onValidityChange?.(true);
        onChange('');
        return;
      }
      if (minute && value && selected === inputValue) return;
      const local = minute ? selected.slice(0, 16) : selected;
      const resolved = zone && resolveRepeatedTimes ? campusTimeResolution(local, zone, minimumDate, maximumDate) : null;
      if (zone && resolved?.choices.length) {
        setRepeated({ zone, wallTime: local, options: resolved.choices });
        setInvalidValue(local);
        setInvalid(false);
        onValidityChange?.(false);
        onChange('');
        return;
      }
      setRepeated(null);
      const next = mode === 'date' ? browserCalendarDay(selected) && (!min || selected >= min) && (!max || selected <= max) ? selected : null
        : resolved ? resolved.instant : browserLocalDateTimeIso(local, minimumDate, maximumDate, zone);
      if (zone) { setInvalidValue(next ? '' : selected); if (!next) onChange(''); }
      setInvalid(!next); onValidityChange?.(Boolean(next)); if (next) onChange(next);
    },
    style: { width: '100%', boxSizing: 'border-box', minWidth: 0, minHeight: 44, fontSize: 16, padding: 10, border: variant === 'surface' ? '1px solid transparent' : `1px solid ${colors.border}`, borderRadius: 16, color: colors.ink, backgroundColor: variant === 'surface' ? colors.row : colors.surface, colorScheme: dark ? 'dark' : 'light', ...(variant === 'surface' ? { outline: focused ? `2px solid ${colors.link}` : 'none', outlineOffset: 2 } : {}) },
  })}{choices.length ? <ChoiceMenu label="Which occurrence?" value={value} options={choices} disabled={disabled}
    onChange={next => {
      if (!disabled && choices.some(option => option.value === next)) { onValidityChange?.(true); onChange(next); }
    }} /> : null}{invalid && (!zone || !value) ? <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 14, lineHeight: 20 }}>{zone ? 'Choose a time within the allowed range that occurs once in the campus time zone.' : 'Choose a valid local date and time within the allowed range.'}</Text> : null}</View>;
}
