import { useState } from 'react';
import { Platform, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ControlButton } from './DomainControls';
import { TemporalValueControl } from './TemporalValueControl';
import { useTheme } from './theme';

export interface ClockFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  rowLabel?: string;
}

export function ClockField({ label, value, onChange, disabled, rowLabel }: ClockFieldProps) {
  const [open, setOpen] = useState(false);
  const { colors, dark } = useTheme();
  const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const [hour, minute] = (valid ? value : '12:00').split(':').map(Number) as [number, number];
  const date = new Date(2000, 0, 1, hour, minute);
  const displayValue = valid ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date) : 'Choose';
  return <View style={{ gap: 8 }}>
    {rowLabel ? <TemporalValueControl label={rowLabel} accessibilityLabel={label} value={displayValue}
      disabled={disabled} onPress={() => setOpen(true)} />
      : <ControlButton title={`${label} · ${value || 'Choose'}`} disabled={disabled} onPress={() => setOpen(true)} />}
    {open ? <>
      <DateTimePicker mode="time" display={Platform.OS === 'ios' ? 'spinner' : 'default'} value={date} disabled={disabled}
        accessibilityLabel={label} themeVariant={dark ? 'dark' : 'light'} accentColor={colors.action}
        onChange={(_event, next) => {
          if (!disabled && next) onChange(`${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`);
          if (Platform.OS !== 'ios') setOpen(false);
        }} />
      {Platform.OS === 'ios' ? <ControlButton title="Done" onPress={() => setOpen(false)} /> : null}
    </> : null}
  </View>;
}
