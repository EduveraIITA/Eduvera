import { createElement, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Empty, LinkButton, SearchField } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { Icon } from '../ui/Icon';
import { CheckIcon } from 'phosphor-react-native/src/icons/Check';
import { nativeCalendarShiftDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { nativeScheduleDestination, type NativeScheduleAccess } from '../lib/schedule-access';
const qOf=(href:string)=>new URLSearchParams(href.split('#')[0]!.split('?')[1]??'');
export function scheduleHref(href: string, values: Record<string, string>) { const q = qOf(href); for (const [key, value] of Object.entries(values)) value ? q.set(key, value) : q.delete(key); return href.split('#')[0]!.split('?')[0] + (q.size ? `?${q}` : ''); }
export function ChoiceList({ label, options, ids, onChange, disabled, limit = 7 }: { label: string; options: readonly { id: string; label: string }[]; ids: string[]; onChange: (ids: string[]) => void; disabled?: boolean; limit?: number }) {
  const { colors } = useTheme();
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), filtered = options.filter(option => option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const visible = filtered.slice((page - 1) * 12, page * 12), searchSubject = label.split(' · ')[0]!.toLocaleLowerCase();
  return <Disclosure title={label}>
    {options.length > 12 ? <SearchField label={`Find ${searchSubject}`} placeholder={`Search ${searchSubject}`} value={search} onChangeText={value => { setSearch(value); setPage(1); }} disabled={disabled} /> : null}
    {visible.map((option, index) => {
      const checked = ids.includes(option.id), optionDisabled = !!disabled || ids.length >= limit && !checked;
      return <Pressable key={option.id} accessibilityRole="checkbox" accessibilityLabel={option.label} aria-checked={checked}
        accessibilityState={{ checked, disabled: optionDisabled }} disabled={optionDisabled}
        onPress={() => onChange(checked ? ids.filter(id => id !== option.id) : [...ids, option.id])}
        style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12,
          paddingVertical: 10, borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border,
          opacity: optionDisabled ? .45 : pressed ? .65 : 1 })}>
        <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, color: colors.ink }}>{option.label}</Text>
        <View pointerEvents="none" style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1,
          borderColor: checked ? colors.action : colors.muted, backgroundColor: checked ? colors.action : 'transparent',
          justifyContent: 'center', alignItems: 'center' }}>
          {checked ? <CheckIcon size={16} weight="bold" color={colors.onAction} /> : null}
        </View>
      </Pressable>;
    })}
    {!filtered.length ? <Empty title="No matching current options" /> : null}
    {page > 1 || page * 12 < filtered.length ? <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><ControlButton title="Previous options" disabled={disabled || page <= 1} onPress={() => setPage(page - 1)} /><ControlButton title="Next options" disabled={disabled || page * 12 >= filtered.length} onPress={() => setPage(page + 1)} /></View> : null}
  </Disclosure>;
}

const weekdays = [
  ['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'],
  ['Fri', 'Friday'], ['Sat', 'Saturday'], ['Sun', 'Sunday'],
] as const;

export function WeekdayPicker({ selected, disabled, onChange }: {
  selected: readonly number[];
  disabled?: boolean;
  onChange(value: number[]): void;
}) {
  const { colors, dark } = useTheme();
  return <View style={{ gap: 8 }}>
    <Text style={{ color: colors.ink, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>Repeats on</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
      {weekdays.map(([shortName, fullName], index) => {
        const day = index + 1, checked = selected.includes(day);
        return <Pressable key={day} accessibilityRole="checkbox" accessibilityLabel={fullName} aria-checked={checked}
          accessibilityState={{ checked, disabled }} disabled={disabled}
          onPress={() => onChange(checked ? selected.filter(value => value !== day) : [...selected, day].sort((a, b) => a - b))}
          style={({ pressed }) => ({ minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 12,
            justifyContent: 'center', alignItems: 'center', borderWidth: 1,
            borderColor: checked ? colors.link : colors.border,
            backgroundColor: checked ? (dark ? colors.border : colors.surface) : colors.row,
            opacity: disabled ? .45 : pressed ? .65 : 1 })}>
          <Text style={{ color: checked ? colors.link : colors.ink, fontSize: 14, fontWeight: '600' }}>{shortName}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}
type TeacherSelection = { teacher_user_id: string | null; teacher_person_id?: string | null };
export function ScheduleTeacherField({ selection, teachers, offlineTeachers, allowOffline, disabled, onChange }: {
  selection: TeacherSelection;
  teachers: readonly { id: string; name: string }[];
  offlineTeachers?: readonly { id: string; name: string; retained_only?: boolean }[];
  allowOffline: boolean;
  disabled: boolean;
  onChange(value: TeacherSelection): void;
}) {
  const personPrefix = 'person:';
  const people = (allowOffline ? offlineTeachers ?? [] : []).filter(person =>
    !person.retained_only || person.id === selection.teacher_person_id);
  return <ChoiceMenu label="Teacher" showLabel value={selection.teacher_person_id ? personPrefix + selection.teacher_person_id : selection.teacher_user_id ?? ''}
    options={[
      { value: '', label: 'Unassigned' },
      ...teachers.map(teacher => ({ value: teacher.id, label: teacher.name })),
      ...people.map(person => ({
        value: personPrefix + person.id,
        label: person.name + (person.retained_only ? ' · Existing assignment' : ' · No app assignment'),
      })),
    ]} disabled={disabled} onChange={value => {
      const person = value.startsWith(personPrefix);
      onChange({
        teacher_user_id: value && !person ? value : null,
        ...(offlineTeachers ? { teacher_person_id: person ? value.slice(personPrefix.length) : null } : {}),
      });
    }} />;
}
export function ScheduleTimeField({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false), { dark, colors } = useTheme(), parsed = /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '09:00';
  if (Platform.OS === 'web') return createElement('label', { style: { display: 'grid', gap: 8, color: colors.muted, fontSize: 14 } }, label, createElement('input', { type: 'time', value, disabled, 'aria-label': label, onChange: (event: { target: { value: string } }) => onChange(event.target.value), style: { minHeight: 44, padding: 12, fontSize: 16, borderRadius: 16, border: `1px solid ${colors.border}`, backgroundColor: colors.surface, color: colors.ink } }));
  return <View style={{ gap: 8 }}><ControlButton title={`${label}: ${value}`} disabled={disabled} onPress={() => setOpen(true)} />{open ? <><DateTimePicker mode="time" display={Platform.OS === 'ios' ? 'spinner' : 'default'} value={new Date(`2000-01-01T${parsed}:00`)} disabled={disabled} themeVariant={dark ? 'dark' : 'light'} accentColor={colors.action} accessibilityLabel={label} onChange={(_event, next) => { if (Platform.OS !== 'ios') setOpen(false); if (next) onChange(`${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`); }} />{Platform.OS === 'ios' ? <ControlButton title="Done" onPress={() => setOpen(false)} /> : null}</> : null}</View>;
}

function ScheduleDateControl({ date, disabled, onChange }: {
  date: string; disabled: boolean; onChange: (date: string) => void;
}) {
  const { colors, dark } = useTheme();
  const [open, setOpen] = useState(false);
  if (Platform.OS === 'web') return createElement('input', {
    type: 'date', value: date, disabled, 'aria-label': 'Select timetable date',
    onChange: (event: { target: { value: string } }) => {
      if (nativeCalendarValidDate(event.target.value)) onChange(event.target.value);
    },
    style: { width: '100%', boxSizing: 'border-box', minWidth: 0, minHeight: 44, fontSize: 16, padding: 8,
      border: `1px solid ${colors.border}`, borderRadius: 16, color: colors.ink, backgroundColor: colors.surface,
      colorScheme: dark ? 'dark' : 'light' },
  });
  if (Platform.OS === 'ios' || open) return <DateTimePicker mode="date"
    display={Platform.OS === 'ios' ? 'compact' : 'default'} timeZoneName="UTC" value={new Date(`${date}T12:00:00Z`)}
    disabled={disabled} style={{ minHeight: 44 }} themeVariant={dark ? 'dark' : 'light'} accentColor={colors.action}
    onValueChange={(_event, value) => { setOpen(false); if (!disabled) onChange(value.toISOString().slice(0, 10)); }}
    onDismiss={() => setOpen(false)} accessibilityLabel="Select timetable date"
  />;
  return <ControlButton title="Choose date" disabled={disabled} onPress={() => setOpen(true)} />;
}

export function ScheduleDateNavigation({ date, today, disabled = false, step = 1, onChange }: {
  date: string; today: string; disabled?: boolean; step?: 1 | 7; onChange: (date: string) => void;
}) {
  return <View style={scheduleStyles.dateBar}>
    <Pressable accessibilityRole="button" accessibilityLabel={step === 7 ? "Previous week" : "Previous day"} disabled={disabled}
      accessibilityState={{ disabled }} onPress={() => onChange(nativeCalendarShiftDay(date, -step))} style={scheduleStyles.dateArrow}>
      <Icon name="back" size={20} muted />
    </Pressable>
    <View style={scheduleStyles.dateField}><ScheduleDateControl date={date} disabled={disabled} onChange={onChange} /></View>
    <Pressable accessibilityRole="button" accessibilityLabel={step === 7 ? "Next week" : "Next day"} disabled={disabled}
      accessibilityState={{ disabled }} onPress={() => onChange(nativeCalendarShiftDay(date, step))} style={scheduleStyles.dateArrow}>
      <Icon name="arrow" size={20} muted />
    </Pressable>
    {today && date !== today ? <View style={scheduleStyles.dateJump}>
      <LinkButton title="Today" disabled={disabled} onPress={() => onChange(today)} />
    </View> : null}
  </View>;
}

export function ScheduleChoices({ href, onNavigate, options, selected, disabled }: {
  href: string; onNavigate: (href: string) => void; options: NativeScheduleAccess[];
  selected: NativeScheduleAccess; disabled?: boolean;
}) {
  if (options.length <= 1) return null;
  return <ChoiceMenu label="Choose schedule" value={selected.surface.key}
    options={options.map(option => ({ value: option.surface.key, label: option.surface.label }))} disabled={disabled}
    onChange={value => {
      const option = options.find(candidate => candidate.surface.key === value);
      if (option) onNavigate(nativeScheduleDestination(option.surface.href, qOf(href)));
    }}
  />;
}

const scheduleStyles = StyleSheet.create({
  dateBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  dateField: { flex: 1, minWidth: 144 },
  dateJump: { marginLeft: 'auto' },
  dateArrow: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
});
