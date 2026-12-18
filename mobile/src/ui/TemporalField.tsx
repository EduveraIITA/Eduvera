import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { browserCalendarDay, browserLocalDateTime, browserLocalDateTimeIso, campusTimeResolution, formatCampusDateTime } from '../lib/browser-temporal';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { ChoiceMenu, ControlButton } from './DomainControls';
import type { TemporalFieldProps } from './TemporalField.types';
import { TemporalValueControl } from './TemporalValueControl';
import { useTheme } from './theme';

export function TemporalField(props: TemporalFieldProps) {
  return props.mode === 'datetime' && props.timeZone
    ? <CampusDateTimeField {...props} timeZone={props.timeZone} />
    : <DeviceTemporalField {...props} />;
}

function DeviceTemporalField({ label, mode, value, onChange, disabled, minimumDate, maximumDate, rowLabel, initialDate, onEditingChange, locale }: TemporalFieldProps) {
  const [open, setOpen] = useState<'date' | 'time' | null>(null);
  const date = value ? new Date(mode === 'date' && browserCalendarDay(value) ? value + 'T12:00:00' : value) : initialDate ?? new Date();
  const change = (selected: Date) => onChange(mode === 'date' ? `${selected.getFullYear()}-${String(selected.getMonth() + 1).padStart(2, '0')}-${String(selected.getDate()).padStart(2, '0')}` : selected.toISOString());
  const choose = (next: 'date' | 'time' | null) => { setOpen(next); onEditingChange?.(next !== null); };
  const display = value ? workspaceDateLabel(value, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, time: mode === 'datetime', locale }) : 'Choose';
  return <View style={{ gap: 8 }}>{rowLabel ? <TemporalValueControl label={rowLabel} accessibilityLabel={label} value={display} disabled={disabled} onPress={() => choose('date')} /> : <ControlButton title={`${label}: ${display}`} disabled={disabled} onPress={() => choose('date')} />}{open ? <><DateTimePicker mode={Platform.OS === 'ios' && mode === 'datetime' ? 'datetime' : open} value={Number.isFinite(date.getTime()) ? date : new Date()} disabled={disabled} minimumDate={minimumDate} maximumDate={maximumDate} onChange={(event, selected) => { if (selected && event.type !== 'dismissed') change(selected); if (Platform.OS !== 'ios') choose(event.type !== 'dismissed' && mode === 'datetime' && open === 'date' ? 'time' : null); }} />{Platform.OS === 'ios' ? <ControlButton title="Done" onPress={() => choose(null)} /> : null}</> : null}</View>;
}

function CampusDateTimeField({ label, value, onChange, disabled, minimumDate, maximumDate, rowLabel, timeZone, initialDate, resolveRepeatedTimes, locale, onValidityChange }: TemporalFieldProps & { timeZone: string }) {
  const { colors } = useTheme();
  const [stage, setStage] = useState<'date' | 'time' | null>(null);
  const [calendarDate, setCalendarDate] = useState<Date>(() => new Date());
  const [clockTime, setClockTime] = useState('12:00:00');
  const [invalid, setInvalid] = useState(false);
  const [repeated, setRepeated] = useState<{ zone: string; wallTime: string } | null>(null);
  const choices = repeated?.zone === timeZone
    ? campusTimeResolution(repeated.wallTime, timeZone, minimumDate, maximumDate).choices : [];
  const inline = Platform.OS === 'ios';
  const display = value ? formatCampusDateTime(value, timeZone, locale) : choices[0]
    ? workspaceDateLabel(choices[0].value, { time: true, timeZone, locale }) : 'Choose';

  function open() {
    if ((!invalid && !repeated) || value) {
      const saved = value ? new Date(value) : initialDate ?? new Date();
      const current = Number.isFinite(saved.getTime()) ? saved : initialDate ?? new Date();
      setCalendarDate(current);
      setClockTime(browserLocalDateTime(current, timeZone).slice(11) || '12:00:00');
    }
    setStage('date');
  }
  function commit(time: string) {
    const day = browserLocalDateTime(calendarDate, timeZone).slice(0, 10);
    const wallTime = `${day}T${time}`;
    const resolved = resolveRepeatedTimes ? campusTimeResolution(wallTime, timeZone, minimumDate, maximumDate) : null;
    if (resolved?.choices.length) {
      setRepeated({ zone: timeZone, wallTime });
      setInvalid(false);
      onValidityChange?.(false);
      onChange('');
      setStage(null);
      return;
    }
    setRepeated(null);
    const instant = resolved ? resolved.instant : browserLocalDateTimeIso(wallTime, minimumDate, maximumDate, timeZone);
    setInvalid(!instant);
    onValidityChange?.(Boolean(instant));
    onChange(instant ?? '');
    if (instant || !inline) setStage(null);
  }

  return <View style={{ gap: 8 }}>
    {rowLabel ? <TemporalValueControl label={rowLabel} accessibilityLabel={label} value={display} disabled={disabled} onPress={open} /> : <ControlButton title={`${label}: ${display}`} disabled={disabled} onPress={open} />}
    {stage === 'date' ? <DateTimePicker key="campus-date" accessibilityLabel="Campus date" mode="date" timeZoneName={timeZone} value={calendarDate} disabled={disabled} minimumDate={inline ? minimumDate : undefined} maximumDate={inline ? maximumDate : undefined} onDismiss={() => setStage(null)} onValueChange={(_event, selected) => { setCalendarDate(selected); if (!inline) setStage('time'); }} /> : null}
    {/* The clock carrier is UTC so the native picker cannot normalize an impossible campus time before validation. */}
    {stage === 'time' ? <DateTimePicker key="campus-time" accessibilityLabel="Campus time" mode="time" timeZoneName="UTC" value={new Date(`2000-01-01T${clockTime}Z`)} disabled={disabled} onDismiss={() => setStage(null)} onValueChange={(_event, selected) => { const time = selected.toISOString().slice(11, 23); setClockTime(time); if (!inline) commit(time); }} /> : null}
    {inline && stage === 'date' ? <ControlButton title="Choose time" disabled={disabled} onPress={() => setStage('time')} /> : null}
    {inline && stage === 'time' ? <ControlButton title="Done" disabled={disabled} onPress={() => commit(clockTime)} /> : null}
    {!stage && choices.length ? <ChoiceMenu label="Which occurrence?" value={value} options={choices} disabled={disabled}
      onChange={next => { if (!disabled && choices.some(option => option.value === next)) { onValidityChange?.(true); onChange(next); } }} /> : null}
    {invalid && !value ? <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 14, lineHeight: 20 }}>Choose a time within the allowed range that occurs once in the campus time zone.</Text> : null}
  </View>;
}
