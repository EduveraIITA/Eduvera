import { Platform, Pressable, Text, useWindowDimensions } from 'react-native';
import type { useHeaderBack } from './BackNavigation';
import { Icon } from './Icon';
import { useTheme } from './theme';

export function StackBackControl({ back }: { back: ReturnType<typeof useHeaderBack> }) {
  const { colors } = useTheme(), { fontScale, width } = useWindowDimensions();
  const destination = back.label.replace(/^Back to\s+/i, '').replace(/^./, letter => letter.toLocaleUpperCase());
  return <Pressable accessibilityRole="button" accessibilityLabel={destination === 'Back' ? 'Go back' : `Back to ${destination}`}
    accessibilityState={{ disabled: back.disabled }} disabled={back.disabled} onPress={back.onPress}
    style={{ minHeight: 44, minWidth: 44, maxWidth: 200, paddingHorizontal: Platform.OS === 'ios' ? 8 : 12,
      flexDirection: 'row', alignItems: 'center', gap: 4, opacity: back.disabled ? .45 : 1 }}>
    <Icon name="back" size={22} /><Text numberOfLines={1} style={{ color: colors.link, fontSize: 17 * fontScale, flexShrink: 1 }}>{width < 420 && destination.length > 12 ? 'Back' : destination}</Text>
  </Pressable>;
}
