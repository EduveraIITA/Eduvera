import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useState } from 'react';
import type { SchedulePeriod } from '../../../packages/contracts/src/schedule-period';
import { useTheme } from '../ui/theme';

export const recurringWeekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function RecurringTimetableGrid({ periods, teachers, places, onEdit }: {
  periods: SchedulePeriod[];
  teachers: { id: string; name: string }[];
  places?: { id: string; label: string }[] | undefined;
  onEdit?: ((period: SchedulePeriod) => void) | undefined;
}) {
  const { colors } = useTheme();
  const [viewportWidth, setViewportWidth] = useState(0), [contentWidth, setContentWidth] = useState(0);
  const cells = new Map(periods.map(period => [`${period.weekday}:${period.period_number}`, period]));
  const teacherNames = new Map(teachers.map(teacher => [teacher.id, teacher.name]));
  const roomLabels = new Map(places?.map(place => [place.id, place.label]));
  const periodNumbers = [...new Set(periods.map(period => period.period_number))].sort((a, b) => a - b);
  const weekdays = recurringWeekdays.filter((_, index) => index < 5 || periods.some(period => period.weekday === index + 1));

  return <View style={{ gap: 6 }}><ScrollView horizontal showsHorizontalScrollIndicator accessibilityLabel="Recurring weekly timetable"
    onLayout={event => setViewportWidth(event.nativeEvent.layout.width)} onContentSizeChange={width => setContentWidth(width)}>
    <View style={[styles.grid, { backgroundColor: colors.border, borderColor: colors.border }]}>
      <View style={styles.row}>
        <Text style={[styles.number, { color: colors.muted, backgroundColor: colors.surfaceSoft }]}>Period</Text>
        {weekdays.map(day => <Text key={day} accessibilityRole="header" style={[styles.header, { color: colors.ink, backgroundColor: colors.surfaceSoft }]}>{day}</Text>)}
      </View>
      {periodNumbers.map(number => <View key={number} style={styles.row}>
        <Text style={[styles.number, { color: colors.ink, backgroundColor: colors.surfaceSoft }]}>{number}</Text>
        {weekdays.map(day => {
          const period = cells.get(`${recurringWeekdays.indexOf(day) + 1}:${number}`);
          if (!period) return <View key={day} style={[styles.cell, { backgroundColor: colors.surface }]} />;
          const time = `${period.starts_at.slice(0, 5)}–${period.ends_at.slice(0, 5)}`;
          const teacher = teacherNames.get(period.teacher_person_id ?? period.teacher_user_id ?? '');
          const detail = [teacher ?? (period.slot_type === 'class' ? 'Teacher needed' : ''), (period.space_id && roomLabels.get(period.space_id)) || period.room].filter(Boolean).join(' · ');
          const contents = <>
            <Text style={[styles.title, { color: colors.ink }]}>{period.title}</Text>
            <Text style={[styles.detail, { color: colors.muted }]}>{time}</Text>
            {detail ? <Text style={[styles.detail, { color: colors.muted }]}>{detail}</Text> : null}
          </>;
          const label = `${day}, period ${number}, ${period.title}, ${time}${detail ? `, ${detail}` : ''}`;
          return onEdit
            ? <Pressable key={day} accessibilityRole="button" accessibilityLabel={`Edit ${label}`} onPress={() => onEdit(period)}
                style={({ pressed }) => [styles.cell, { backgroundColor: pressed ? colors.surfaceSoft : colors.surface }]}>{contents}</Pressable>
            : <View key={day} accessible accessibilityLabel={label} style={[styles.cell, { backgroundColor: colors.surface }]}>{contents}</View>;
        })}
      </View>)}
    </View>
  </ScrollView>{viewportWidth > 0 && contentWidth > viewportWidth + 1 ? <Text style={[styles.detail, { color: colors.muted }]}>Scroll sideways to see all days.</Text> : null}</View>;
}

const styles = StyleSheet.create({
  grid: { borderWidth: 1, borderRadius: 14, overflow: 'hidden', gap: 1 },
  row: { flexDirection: 'row', gap: 1 },
  number: { width: 53, paddingHorizontal: 7, paddingVertical: 12, fontSize: 12, fontWeight: '600' },
  header: { width: 140, padding: 11, fontSize: 13, fontWeight: '600' },
  cell: { width: 140, minHeight: 68, padding: 11, gap: 3 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  detail: { fontSize: 12, lineHeight: 16 },
});
