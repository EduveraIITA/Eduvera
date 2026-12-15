import { createElement } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from './theme';
import type { ClockFieldProps } from './ClockField';

export function ClockField({ label, value, onChange, disabled, rowLabel }: ClockFieldProps) {
  const { colors, dark } = useTheme();
  return <View style={{ gap: 6 }}>
    <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{rowLabel ?? label}</Text>
    {createElement('input', {
      type: 'time', value, disabled, 'aria-label': label,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      style: { width: '100%', minWidth: 0, minHeight: 44, boxSizing: 'border-box', fontSize: 16, padding: 10,
        border: `1px solid ${colors.border}`, borderRadius: 16, background: colors.surface, color: colors.ink,
        colorScheme: dark ? 'dark' : 'light' },
    })}
  </View>;
}
