import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useTheme } from '../ui/theme';

export type PublishedScheduleItem = {
  id: string;
  title: string;
  time: string;
  detail?: string;
  cancelled?: boolean;
  onPress(): void;
};
export type PublishedScheduleDay = { key: string; label: string; items: PublishedScheduleItem[] };

/** The published week shares the owning schedule's exact item links.
 * Parallel activities stay visible in their respective day columns. */
export function PublishedScheduleGrid({ days }: { days: PublishedScheduleDay[] }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const grid = days.length > 1 && width >= 1100;
  return <View accessibilityLabel="Published weekly timetable" style={[styles.week, !grid && { flexDirection: "column" }]}>
    {days.map(day => <View key={day.key} style={[styles.day, grid ? styles.weekday : styles.narrowDay, !grid && { borderBottomColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>{day.label}</Text>
      {day.items.length ? day.items.map(item => <Pressable key={item.id} accessibilityRole="button"
        accessibilityLabel={`${day.label}, ${item.time}, ${item.title}${item.detail ? `, ${item.detail}` : ''}${item.cancelled ? ', cancelled' : ''}`}
        onPress={item.onPress} style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSoft,
          borderLeftColor: item.cancelled ? colors.danger : colors.link, opacity: pressed ? 0.7 : 1 }]}>
        <Text style={[styles.time, { color: item.cancelled ? colors.danger : colors.link }]}>{item.time}</Text>
        <Text style={[styles.title, { color: colors.ink }]}>{item.title}</Text>
        {item.detail ? <Text style={[styles.detail, { color: colors.muted }]}>{item.detail}</Text> : null}
        {item.cancelled ? <Text style={[styles.detail, { color: colors.danger }]}>Cancelled</Text> : null}
      </Pressable>) : <Text style={[styles.detail, { color: colors.muted }]}>No sessions</Text>}
    </View>)}
  </View>;

}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', gap: 8 },
  day: { gap: 6 },
  weekday: { flex: 1, minWidth: 0 },
  narrowDay: { flexShrink: 0, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8 },
  heading: { fontSize: 14, fontWeight: '700', paddingVertical: 8, paddingHorizontal: 4 },
  card: { padding: 12, borderRadius: 10, borderLeftWidth: 3, gap: 4 },
  time: { fontSize: 12, fontWeight: '700' },
  title: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  detail: { fontSize: 12, lineHeight: 17 },
});
