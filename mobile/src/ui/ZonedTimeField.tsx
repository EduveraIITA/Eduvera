import { useState } from 'react';
import { Text, View } from 'react-native';
import { diningFold, diningInput, diningInstant, diningTimeOptions } from '../../../packages/contracts/src/dining-time';
import { ClockField } from './ClockField';
import { ChoiceMenu } from './DomainControls';
import { TemporalField } from './TemporalField';
import { useTheme } from './theme';
import { workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { themeRadii } from './theme-tokens';

type ZonedTimeFieldProps = {
  label: string;
  value: string;
  onChange(value: string): void;
  timezone: string;
  fold: string;
  onFold(value: string): void;
  disabled?: boolean;
  grouped?: boolean;
  clockLabel?: string;
};

export function ZonedTimeField({
  label, value, onChange, timezone, fold, onFold, disabled, grouped, clockLabel = 'Campus time',
}: ZonedTimeFieldProps) {
  const { colors } = useTheme();
  let options: string[] = [];
  try {
    options = diningTimeOptions(value, timezone);
  } catch {
    // An invalid source clock cannot resolve a local time.
  }

  return <View style={grouped ? { backgroundColor: colors.row, borderRadius: themeRadii.radiusCard, padding: 16, gap: 4 } : undefined}>
    {grouped ? <Text style={{ color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: '600' }}>{label}</Text> : null}
    <TemporalField label={`${label} · date`} rowLabel={grouped ? 'Date' : undefined} mode="date"
      value={value.slice(0, 10)} onChange={date => onChange(`${date}T${value.slice(11, 16) || '12:00'}`)} disabled={disabled || !timezone} />
    <ClockField label={`${label} · ${clockLabel.toLowerCase()}`} rowLabel={grouped ? 'Time' : undefined}
      value={value.slice(11, 16)} onChange={time => onChange(`${value.slice(0, 10)}T${time}`)} disabled={disabled || !timezone} />
    {options.length > 1 ? <ChoiceMenu label="This clock hour occurs twice" value={fold} options={[
      { value: '', label: 'Choose which occurrence' },
      { value: 'earlier', label: 'Earlier occurrence' },
      { value: 'later', label: 'Later occurrence' },
    ]} onChange={onFold} disabled={disabled} /> : null}
    {timezone ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{clockLabel === 'Campus time' && timezone === 'UTC' ? 'Time zone' : clockLabel} · {workspaceTimeZoneLabel(timezone)}</Text> : null}
  </View>;
}

/** Preserve the original instant until the operator changes the displayed time. */
export function RecordedZonedTimeField({ label, initial, timezone, onChange, disabled, clockLabel, grouped }: {
  label: string;
  initial: string;
  timezone: string;
  onChange(value: string): void;
  disabled?: boolean;
  clockLabel?: string;
  grouped?: boolean;
}) {
  const [original] = useState(() => ({
    instant: initial,
    wall: initial ? diningInput(initial, timezone) : '',
    fold: initial ? diningFold(initial, timezone) : '',
  }));
  const [wall, setWall] = useState(original.wall);
  const [fold, setFold] = useState(original.fold);
  const [error, setError] = useState('');
  const { colors } = useTheme();

  const update = (value: string, occurrence: string) => {
    setWall(value);
    setFold(occurrence);
    if (value === original.wall && occurrence === original.fold) {
      setError('');
      onChange(original.instant);
      return;
    }
    try {
      onChange(diningInstant(value, timezone, occurrence));
      setError('');
    } catch (cause) {
      onChange('');
      setError(cause instanceof Error ? cause.message : 'Choose a valid local time.');
    }
  };

  return <>
    <ZonedTimeField label={label} value={wall} timezone={timezone} fold={fold} disabled={disabled}
      clockLabel={clockLabel} grouped={grouped} onChange={value => update(value, '')} onFold={occurrence => update(wall, occurrence)} />
    {error ? <Text accessibilityRole="alert" style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{error}</Text> : null}
  </>;
}
