import { useState } from 'react';
import { View } from 'react-native';
import type { CampusQrAttendanceRules, CampusQrAttendanceWindow } from '../../../packages/contracts/src/wire/features/campusQrAttendanceRules';
import type { CampusEventAttendanceWindow, EventAttendanceWindow } from '../../../packages/contracts/src/wire/features/campusEventAttendanceWindow';
import type { CampusEventObservationWindow, EventObservationWindow } from '../../../packages/contracts/src/wire/features/campusEventObservationWindow';
import type { CampusDailyRegisterDeadline } from '../../../packages/contracts/src/wire/features/campusDailyRegisterDeadline';
import { ClockField } from '../ui/ClockField';
import { useApi } from '../lib/query';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { Alert } from '../ui/Alert';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton } from '../ui/DomainControls';
import { Button, Empty, Field, Loading, Notice } from '../ui/components';
import type { SetupWriter } from './SetupCommand';
import { campusDailyDeadlineValid, campusEventWindowValid, campusObservationWindowValid, campusQrWindowValid, setupCommandPath } from './SetupCommandPolicy';

type Campus = { id: string; name: string };
type Source = CampusQrAttendanceRules | CampusEventAttendanceWindow | CampusEventObservationWindow | CampusDailyRegisterDeadline;
type Window = CampusQrAttendanceWindow | EventAttendanceWindow | EventObservationWindow | { cutoff: string };
type Kind = 'qr' | 'event' | 'observation' | 'deadline';
const hoursOrMinutes = (value: string) => /^\d+$/.test(value) ? Number(value) : NaN;
const rules = {
  qr: {
    operation: 'campusQrRule', field: 'Check-in window',
    description: 'These times apply to student QR check-in for scheduled classes. Your institution still controls whether students can use QR.',
    before: 'Minutes before class · 0–240', after: 'Minutes after class · 0–1440',
    window: (before: string, after: string) => ({ opens_before_minutes: hoursOrMinutes(before), closes_after_minutes: hoursOrMinutes(after) }),
    valid: campusQrWindowValid, review: 'Review check-in rules', target: 'check-in rules',
    summary: (before: string, after: string) => `${before} min before class, ${after} min after`,
  },
  event: {
    operation: 'campusEventWindow', field: 'Event attendance window',
    description: 'Set when assigned staff can enter attendance and how long they have to finish the register. The event or session must have a saved campus location.',
    before: 'Hours before session · 0–168', after: 'Hours after session · 0–720',
    window: (before: string, after: string) => ({ event_entry_hours_before: hoursOrMinutes(before), event_staff_hours_after: hoursOrMinutes(after) }),
    valid: campusEventWindowValid, review: 'Review event attendance rules', target: 'event attendance rules',
    summary: (before: string, after: string) => `${before} hr before the session, ${after} hr after`,
  },
  observation: {
    operation: 'campusObservationWindow', field: 'Event observation window',
    description: 'Set when attendance can have been observed at a session in this campus. Register opening and closing times are set separately.',
    before: 'Observation hours before session · 0–168', after: 'Observation hours after session · 0–168',
    window: (before: string, after: string) => ({ observation_hours_before: hoursOrMinutes(before), observation_hours_after: hoursOrMinutes(after) }),
    valid: campusObservationWindowValid, review: 'Review observation rules', target: 'event observation rules',
    summary: (before: string, after: string) => `${before} hr before the session, ${after} hr after`,
  },
  deadline: {
    operation: 'campusDailyDeadline', field: 'Daily register deadline',
    description: 'This deadline sets when daily class registers appear in Work. Staff can still submit after the deadline.',
    before: 'Submission time', after: '',
    window: (cutoff: string) => ({ cutoff }),
    valid: campusDailyDeadlineValid, review: 'Review daily register deadline', target: 'daily register deadline',
    summary: (cutoff: string) => cutoff,
  },
} as const;

function windowFields(window: Window): [string, string] {
  if ('cutoff' in window) return [window.cutoff, ''];
  if ('opens_before_minutes' in window) return [String(window.opens_before_minutes), String(window.closes_after_minutes)];
  if ('observation_hours_before' in window) return [String(window.observation_hours_before), String(window.observation_hours_after)];
  return [String(window.event_entry_hours_before), String(window.event_staff_hours_after)];
}

function sourceMatches(value: Source | undefined, schoolId: string, campusId: string, kind: Kind): value is Source {
  const { valid } = rules[kind];
  return !!value && value.campus_id === campusId && value.school_id === schoolId &&
    (kind !== 'deadline' || 'campus_time_zone' in value && !!value.campus_time_zone && !!value.institution_time_zone) &&
    valid(value.institution_default) && (value.override === null || valid(value.override));
}

export function CampusAttendanceWindowsScreen({ schoolId, writer, kind = 'qr' }: { schoolId: string; writer: SetupWriter; kind?: Kind }) {
  const source = useApi<{ school: { id: string }; campuses: Array<Campus & { status: string }> }>(
    `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`);
  if (source.isPending) return <Loading />;
  if (!canRetainScopedRead(source.data, source.error) || source.data?.school.id !== schoolId) {
    return <Empty title="Campus list could not load" message={source.error?.message} onRetry={() => void source.refetch()} />;
  }
  return <CampusAttendanceWindowFields schoolId={schoolId} writer={writer} kind={kind} limited={source.isError}
    campuses={source.data.campuses.filter(campus => campus.status === 'active')} />;
}

export function CampusAttendanceWindowFields({ schoolId, writer, limited, campuses, kind = 'qr', fixedCampusId }: {
  schoolId: string; writer: SetupWriter; limited: boolean; campuses: readonly Campus[]; kind?: Kind; fixedCampusId?: string;
}) {
  const config = rules[kind];
  const [selection, setSelection] = useState('');
  const [dirty, setDirty] = useState(false);
  const campus = campuses.find(item => item.id === (fixedCampusId ?? selection));
  const changeCampus = (value: string) => {
    const select = () => { setSelection(value); setDirty(false); };
    if (dirty) {
      Alert.alert('Discard these changes?', `You have unsaved ${config.target} for this campus.`, [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Change campus', style: 'destructive', onPress: select },
      ]);
    } else select();
  };
  useScreenExitGuard({ dirty: dirty && !writer.pending, message: `Discard these unsaved ${config.target}?` });
  return <View style={{ gap: 12 }}>
    <Notice message={config.description} />
    {limited ? <Notice tone="warning" message="Refresh the campus list before saving." /> : null}
    {!fixedCampusId && campuses.length ? <ChoiceMenu label="Campus" showLabel value={selection} disabled={writer.locked || limited}
      options={[{ value: '', label: 'Choose a campus' }, ...campuses.map(item => ({ value: item.id, label: item.name }))]} onChange={changeCampus} /> : null}
    {!campuses.length ? <Notice message="Add an active campus to configure its attendance rules." /> : null}
    {campus ? <CampusRuleSource key={campus.id} kind={kind} schoolId={schoolId} campus={campus} writer={writer}
      readLocked={limited} onDirty={setDirty} /> : null}
  </View>;
}

function CampusRuleSource({ schoolId, campus, writer, readLocked, onDirty, kind }: {
  schoolId: string; campus: Campus; kind: Kind; writer: SetupWriter; readLocked: boolean; onDirty(value: boolean): void;
}) {
  const query = useApi<Source>(setupCommandPath({ schoolId, operation: rules[kind].operation, resource: campus.id }));
  if (query.isPending) return <Loading />;
  if (!canRetainScopedRead(query.data, query.error) || !sourceMatches(query.data, schoolId, campus.id, kind)) {
    return <Empty title="Attendance rules could not load" message={query.error?.message} onRetry={() => void query.refetch()} />;
  }
  return <CampusRuleEditor current={query.data} campus={campus} kind={kind} writer={writer} readLocked={readLocked || query.isError}
    reload={async () => { const result = await query.refetch(); return !result.error && sourceMatches(result.data, schoolId, campus.id, kind) ? result.data : undefined; }} onDirty={onDirty} />;
}

function initialDraft(source: Source) {
  const [before, after] = windowFields(source.override ?? source.institution_default);
  return { custom: source.override !== null, before, after };
}

function CampusRuleEditor({ current, campus, writer, readLocked, reload, onDirty, kind }: {
  current: Source; campus: Campus; kind: Kind; writer: SetupWriter; readLocked: boolean;
  reload(): Promise<Source | undefined>; onDirty(value: boolean): void;
}) {
  const config = rules[kind];
  const [basis, setBasis] = useState(current);
  const [draft, setDraft] = useState(() => initialDraft(current));
  const stale = current.revision !== basis.revision || current.institution_revision !== basis.institution_revision ||
    ('campus_time_zone' in current && 'campus_time_zone' in basis &&
      (current.campus_time_zone !== basis.campus_time_zone || current.institution_time_zone !== basis.institution_time_zone));
  const locked = readLocked || writer.locked || stale;
  const baseline = initialDraft(basis);
  const differs = (next: typeof draft) => next.custom !== baseline.custom ||
    (next.custom && (next.before !== baseline.before || next.after !== baseline.after));
  const dirty = differs(draft);
  const edit = (updates: Partial<typeof draft>) => {
    const next = { ...draft, ...updates };
    setDraft(next);
    onDirty(differs(next));
  };
  const reset = (source: Source) => {
    setBasis(source);
    setDraft(initialDraft(source));
    onDirty(false);
  };
  const window = draft.custom ? config.window(draft.before, draft.after) : null;
  const campusZone = 'campus_time_zone' in current ? current.campus_time_zone : '';
  const institutionZone = 'institution_time_zone' in current ? ` · ${current.institution_time_zone}` : '';

  return <>
    <ChoiceMenu label={config.field} showLabel value={draft.custom ? 'custom' : 'default'} disabled={locked}
      options={[{ value: 'default', label: 'Use institution default' }, { value: 'custom', label: kind === 'deadline' ? 'Set campus deadline' : 'Set campus hours' }]}
      onChange={value => edit({ custom: value === 'custom' })} />
    {draft.custom ? kind === 'deadline' ? <ClockField label={`${config.before} · ${campusZone}`}
      value={draft.before} onChange={before => edit({ before })} disabled={locked} /> : <>
      <Field label={config.before} value={draft.before} onChangeText={before => edit({ before })} keyboardType="number-pad" editable={!locked} />
      <Field label={config.after} value={draft.after} onChangeText={after => edit({ after })} keyboardType="number-pad" editable={!locked} />
    </> : <Notice message={`Institution default · ${config.summary(...windowFields(current.institution_default))}${institutionZone}`} />}
    {stale || readLocked ? <Notice tone="warning" message="Load the current rules before saving. Your edits are still here." /> : null}
    {stale || readLocked ? <ControlButton title="Load current rules" disabled={writer.locked} onPress={() => {
      const load = () => { void reload().then(source => { if (source) reset(source); }); };
      if (dirty) Alert.alert('Discard these changes?', 'Load the current campus rules and clear your edits.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Load rules', onPress: load },
      ]);
      else load();
    }} /> : null}
    <Button title={config.review} disabled={locked || !dirty || window !== null && !config.valid(window)}
      onPress={() => Alert.alert(`Save ${config.target} for ${campus.name}?`,
        window ? `${config.summary(...windowFields(window))}${campusZone ? ` · ${campusZone}` : ''}.`
          : 'This campus will follow the institution default.',
        [{ text: 'Keep editing', style: 'cancel' }, { text: 'Save rules', onPress: () => {
          void writer.run({ operation: config.operation, method: 'PUT', resource: campus.id, body: {
            expected_revision: basis.revision, expected_institution_revision: basis.institution_revision, override: window,
            ...('campus_time_zone' in basis ? { expected_campus_time_zone: basis.campus_time_zone,
              expected_institution_time_zone: basis.institution_time_zone } : {}),
          }}).then(result => { if (result) void reload().then(source => { if (source) reset(source); }); });
        } }])} />
  </>;
}
