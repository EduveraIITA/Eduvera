import { useState, type ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { resourceTagLabel, workspaceClockLabel, workspaceDateLabel, workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { useSession } from '../auth/SessionProvider';
import type { useRecordedCommand } from '../lib/recorded-command';
import { TemporalField } from '../ui/TemporalField';
import { Button, Notice, Row, Section } from '../ui/components';
import { ControlButton } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';

export interface DomainScreenProps { href: string; onNavigate: (href: string) => void }
export type RecordedWrite = ReturnType<typeof useRecordedCommand>;
export function CommandFeedback({ write }: { write: RecordedWrite }) {
  const item = write.pending?.kind === 'item' ? JSON.parse(write.pending.body) as { name: string; quantity?: number; asset_tag?: string } : null;
  return <>
    {write.error ? <Notice tone="warning" message={write.error} /> : null}
    {write.pending ? <Section title={write.pending.phase === 'accepted' ? 'Saved action' : 'Action awaiting confirmation'}>
      {item ? <Row title={item.name} detail={`${item.quantity ?? 1} separate ${(item.quantity ?? 1) === 1 ? 'copy' : 'copies'} · ${resourceTagLabel(item.asset_tag) || 'Automatic tags'}\nOriginal campus and type choices retained.`} /> : null}
      <Notice message={write.pending.kind === 'item' ? write.pending.phase === 'accepted' ? 'The complete item batch was accepted. Recovery only refreshes its saved first copy.' : 'Your exact item batch is securely retained. Recovery resends only that unchanged idempotent request and verifies every copy.' : 'Your exact action is securely retained on this device. Check its result before recording another action.'} />
      <Button title={write.pending.phase === 'accepted' ? 'Refresh saved record' : write.pending.kind === 'item' ? 'Recover the exact item batch' : 'Check result'} busy={write.busy} onPress={() => { void write.check(); }} />
      {['resources', 'dining'].includes(write.pending.domain) && write.pending.phase !== 'accepted' ?
        <ControlButton title="Discard retained save" kind="danger" busy={write.busy} onPress={() => void write.discardRecorded()} /> : null}
      {write.retryAllowed ? <Button title="Retry the same action" kind="secondary" busy={write.busy} onPress={() => { void write.retry(); }} /> : null}
    </Section> : null}
  </>;
}
export function DomainText({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{children}</Text>;
}

export function NativeTimeField({ label, value, onChange, disabled, minimumDate, maximumDate, precision }: { label: string; value: string; onChange: (value: string) => void; disabled?: boolean; minimumDate?: Date; maximumDate?: Date; precision?: 'minute' }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const [mode, setMode] = useState<'date' | 'time' | null>(null);
  const date = Number.isFinite(Date.parse(value)) ? new Date(value) : new Date();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const instant = date.toISOString();
  if (Platform.OS === 'web') return <TemporalField locale={locale} label={`${label} · ${workspaceTimeZoneLabel(timeZone)}`} mode="datetime" value={instant} precision={precision} disabled={disabled} minimumDate={minimumDate} maximumDate={maximumDate} onChange={onChange} />;
  return <View style={{ gap: 8, marginVertical: 8 }}>
    <DomainText>{label} · {workspaceTimeZoneLabel(timeZone)}</DomainText>
    {Platform.OS === 'ios' ? <DateTimePicker accessibilityLabel={label} value={date} mode="datetime" display="compact" minimumDate={minimumDate} maximumDate={maximumDate} disabled={disabled} onChange={(_event, selected) => { if (selected) onChange(selected.toISOString()); }} /> : <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title={workspaceDateLabel(instant, { locale, timeZone })} kind="secondary" disabled={disabled} onPress={() => setMode('date')} /><Button title={workspaceClockLabel(instant, timeZone) ?? 'Choose time'} kind="secondary" disabled={disabled} onPress={() => setMode('time')} /></View>
      {mode ? <DateTimePicker accessibilityLabel={label} value={date} mode={mode} display="default" minimumDate={minimumDate} maximumDate={maximumDate} onChange={(_event, selected) => { setMode(null); if (selected) onChange(selected.toISOString()); }} /> : null}
    </>}
  </View>;
}
export function DomainPages({ page, hasMore, onChange, disabled }: { page: number; hasMore: boolean; onChange: (page: number) => void; disabled?: boolean }) {
  return page > 1 || hasMore ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}><Button title="Previous" kind="secondary" disabled={disabled || page <= 1} onPress={() => onChange(page - 1)} /><DomainText>Page {page}</DomainText><Button title="Next" kind="secondary" disabled={disabled || !hasMore} onPress={() => onChange(page + 1)} /></View> : null;
}
export function domainDate(value: string, timezone?: string, locale?: string | null) {
  return workspaceDateLabel(value, { locale, time: true, timeZone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone });
}
export function domainParams(href: string) { return new URL(href, 'https://thatcampus.invalid').searchParams; }
export function domainHref(route: string, params: URLSearchParams, changes: Record<string, string | undefined>) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value); else next.delete(key);
  return `${route}${next.size ? `?${next}` : ''}`;
}
