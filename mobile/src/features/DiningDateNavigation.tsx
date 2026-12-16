import { useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { diningShiftDate } from '../lib/dining-operations';
import { Button, Notice } from '../ui/components';
import { ControlButton } from '../ui/DomainControls';
import { Icon } from '../ui/Icon';
import { TemporalField } from '../ui/TemporalField';

function DateChoice({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [open, setOpen] = useState(false);
  const selected = new Date(`${value}T12:00:00`);
  if (!Number.isFinite(selected.getTime())) return <Notice tone="warning" message="Choose a valid campus date." />;
  if (Platform.OS === 'web') return <TemporalField label="Dining date" mode="date" value={value} onChange={onChange} />;
  const picker = <DateTimePicker accessibilityLabel="Dining date" value={selected} mode="date" display={Platform.OS === 'ios' ? 'compact' : 'default'} onChange={(_event, next) => { setOpen(false); if (next) onChange(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`); }} />;
  return Platform.OS === 'ios' ? picker : <><Button title={value} kind="secondary" onPress={() => setOpen(true)} />{open ? picker : null}</>;
}

export function DiningDateNavigation({ date, today, onChange }: { date: string; today: string; onChange(date: string): void }) {
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 360 * Math.max(1, fontScale);
  const todayButton = <ControlButton title="Today" onPress={() => onChange(today)} />;
  return <View style={{ gap: 4 }}>
    <View testID="dining-date-row" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous dining day" onPress={() => onChange(diningShiftDate(date, -1))}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Icon name="back" size={20} muted /></Pressable>
      <View style={{ flex: 1, minWidth: 0 }}><DateChoice value={date} onChange={onChange} /></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Next dining day" onPress={() => onChange(diningShiftDate(date, 1))}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Icon name="arrow" size={20} muted /></Pressable>
      {!narrow ? todayButton : null}
    </View>
    {narrow ? <View testID="dining-today-row" style={{ alignItems: 'flex-end' }}>{todayButton}</View> : null}
  </View>;
}
