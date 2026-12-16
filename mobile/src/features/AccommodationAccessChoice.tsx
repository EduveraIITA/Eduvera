import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AccessMode } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { ListGroup } from '../ui/components';
import { useTheme } from '../ui/theme';
import { accommodationAccessChoices } from './accommodation-access-choices';

export function AccommodationAccessChoice({ value, disabled, onChange }: {
  value: AccessMode | null; disabled: boolean; onChange: (value: AccessMode) => void;
}) {
  const { colors } = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel="Access arrangement"><ListGroup inset borderless>{accommodationAccessChoices.map((choice, index) => {
    const checked = value === choice.value;
    return <Pressable key={choice.value} accessibilityRole="radio" accessibilityLabel={choice.label} aria-checked={checked}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => onChange(choice.value)}
      style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingVertical: 12, borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border,
        opacity: disabled ? 0.5 : pressed ? 0.7 : 1 })}>
      <Text style={{ flex: 1, color: colors.ink, fontSize: 15, lineHeight: 21 }}>{choice.label}</Text>
      <View pointerEvents="none" style={{ width: 22, height: 22, borderRadius: 11, borderWidth: checked ? 6 : 1,
        borderColor: checked ? colors.action : colors.muted, backgroundColor: checked ? colors.onAction : 'transparent' }} />
    </Pressable>;
  })}</ListGroup></View>;
}
