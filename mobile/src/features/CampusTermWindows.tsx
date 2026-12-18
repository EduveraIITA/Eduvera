import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import type { AcademicCalendarLabel } from '../../../packages/contracts/src/academic-calendar';
import { academicCalendarChoiceLabel } from '../lib/academic-calendar-choice';
import { useState } from 'react';
import type { InstitutionSetup } from '../../../packages/contracts/src/institution';
import type { CampusTermDates, CampusTermWindow } from '../../../packages/contracts/src/wire/features/campusTermWindows';
import { useApi } from '../lib/query';
import { peopleAcademicHref } from '../lib/people-academic-classes';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton } from '../ui/DomainControls';
import { Button, Empty, Loading, Notice, Page, Section } from '../ui/components';
import { TemporalField } from '../ui/TemporalField';
import { SetupCommandStatus, useSetupCommand, type SetupWriter } from './SetupCommand';
import { campusTermDatesValid, setupCommandPath } from './SetupCommandPolicy';

const draftFrom = (source: CampusTermWindow) => ({
  custom: source.override !== null,
  dates: source.override ?? source.institution_term,
});

type TermChoice = AcademicCalendarLabel & { id: string };
type CampusChoice = { id: string; name: string };

export function CampusTermWindows({ schoolId, terms, href, locked }: { schoolId: string; terms: TermChoice[]; href: string; locked: boolean }) {
  const writer = useSetupCommand(schoolId, href);
  const query = useApi<InstitutionSetup>(`/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`);
  const campuses = query.data?.school.id === schoolId ? query.data.campuses.filter(campus => campus.status === 'active') : null;
  return <Page title="Campus term windows"><ScreenBack title="Academics" titleWhenReturningToFallback fallbackHref={peopleAcademicHref(href, { academic_edit: '' })} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />
    {query.isPending ? <Loading /> : !campuses || !canRetainScopedRead(query.data, query.error) ?
      <Empty title="Campus list could not load" onRetry={() => void query.refetch()} /> :
      <CampusTermWindowFields schoolId={schoolId} terms={terms} campuses={campuses} writer={writer} limited={locked || query.isError} />}
  </Page>;
}

export function CampusTermWindowFields({ schoolId, terms, campuses, writer, limited, fixedCampusId }: {
  schoolId: string; terms: readonly TermChoice[]; campuses: readonly CampusChoice[]; writer: SetupWriter; limited: boolean; fixedCampusId?: string;
}) {
  const [campusId, setCampusId] = useState('');
  const [termId, setTermId] = useState(terms[0]?.id ?? '');
  const [dirty, setDirty] = useState(false);
  const campus = campuses.find(item => item.id === (fixedCampusId ?? campusId)), term = terms.find(item => item.id === termId);
  const blocked = limited || writer.locked;
  const change = (select: () => void) => {
    const proceed = () => { select(); setDirty(false); };
    if (!dirty) proceed();
    else Alert.alert('Discard these dates?', 'Your unsaved campus dates will be cleared.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard dates', style: 'destructive', onPress: proceed },
    ]);
  };
  useScreenExitGuard({ dirty: dirty && !writer.pending, message: 'Discard these unsaved campus term dates?' });
  return <Section title="Timetable planning">
      <Notice message="Set dates for new recurring timetables. Existing schedules and attendance stay as recorded." />
      <ChoiceMenu label="Teaching period" showLabel wrapSelectedLabel value={termId} disabled={blocked}
        options={terms.map(item => ({ value: item.id, label: academicCalendarChoiceLabel(item) }))}
        onChange={value => change(() => setTermId(value))} />
      {!fixedCampusId ? <ChoiceMenu label="Campus" showLabel value={campusId} disabled={blocked} options={[
        { value: '', label: 'Choose a campus' }, ...campuses.map(item => ({ value: item.id, label: item.name })),
      ]} onChange={value => change(() => setCampusId(value))} /> : null}
      {campus && term ? <WindowSource key={`${term.id}:${campus.id}`} schoolId={schoolId} campusName={campus.name} campusId={campus.id} termId={term.id}
        writer={writer} locked={blocked} onDirty={setDirty} /> : null}
  </Section>;
}

function WindowSource({ schoolId, campusId, termId, ...props }: {
  schoolId: string; campusId: string; termId: string; campusName: string; writer: SetupWriter; locked: boolean; onDirty(value: boolean): void;
}) {
  const resource = `${termId}:${campusId}`;
  const query = useApi<CampusTermWindow>(setupCommandPath({ schoolId, operation: 'campusTermWindow', resource }));
  if (query.isPending) return <Loading />;
  if (!canRetainScopedRead(query.data, query.error) || query.data?.school_id !== schoolId || query.data.term_id !== termId || query.data.campus_id !== campusId) {
    return <Empty title="Campus term dates could not load" message={query.error?.message} onRetry={() => void query.refetch()} />;
  }
  return <WindowEditor {...props} locked={props.locked || query.isError} resource={resource} current={query.data}
    reload={async () => { const next = await query.refetch(); return next.isSuccess ? next.data : undefined; }} />;
}

function WindowEditor({ current, campusName, resource, writer, locked, reload, onDirty }: {
  current: CampusTermWindow; campusName: string; resource: string; writer: SetupWriter;
  locked: boolean; reload(): Promise<CampusTermWindow | undefined>; onDirty(value: boolean): void;
}) {
  const { locale } = useInstitutionCalendarPreferences(current.school_id, current.campus_id);
  const datesLabel = (range: CampusTermDates) => `${workspaceDateLabel(range.starts_on, { locale })} – ${workspaceDateLabel(range.ends_on, { locale })}`;
  const [basis, setBasis] = useState(current);
  const [draft, setDraft] = useState(() => draftFrom(current));
  const stale = current.revision !== basis.revision || current.term_revision !== basis.term_revision;
  const active = draft.custom ? draft.dates : null;
  const same = (a: CampusTermDates | null, b: CampusTermDates | null) => a?.starts_on === b?.starts_on && a?.ends_on === b?.ends_on;
  const dirty = !same(active, basis.override);
  const set = (next: typeof draft) => { setDraft(next); onDirty(!same(next.custom ? next.dates : null, basis.override)); };
  const refresh = () => { void reload().then(next => {
    if (next) { setBasis(next); setDraft(draftFrom(next)); onDirty(false); }
  }); };
  const invalid = !!active && (!campusTermDatesValid(active) || active.starts_on < current.institution_term.starts_on || active.ends_on > current.institution_term.ends_on);
  const effective = current.override ? {
    starts_on: current.override.starts_on < current.institution_term.starts_on ? current.institution_term.starts_on : current.override.starts_on,
    ends_on: current.override.ends_on > current.institution_term.ends_on ? current.institution_term.ends_on : current.override.ends_on,
  } : null;
  const hasOverlap = !!effective && effective.starts_on <= effective.ends_on;
  const clipped = !!effective && !same(effective, current.override);
  return <>
    <Notice message={`Institution dates · ${datesLabel(current.institution_term)}`} />
    {clipped && effective ? <Notice tone="warning" message={hasOverlap
      ? `Effective campus dates · ${datesLabel(effective)}. The saved override extends outside the institution term.`
      : 'This campus has no dates within the current institution term. Set new campus dates or use institution dates.'} /> : null}
    {clipped && hasOverlap && effective && draft.custom && invalid ? <ControlButton title="Use effective dates"
      disabled={locked || stale} onPress={() => set({ custom: true, dates: effective })} /> : null}
    <ChoiceMenu label="Campus dates" showLabel value={draft.custom ? 'custom' : 'default'} disabled={locked || stale}
      options={[{ value: 'default', label: 'Use institution dates' }, { value: 'custom', label: 'Set campus dates' }]}
      onChange={value => set({ ...draft, custom: value === 'custom' })} />
    {draft.custom ? <>
      <TemporalField locale={locale} label="Campus term starts" mode="date" value={draft.dates.starts_on} disabled={locked || stale}
        onChange={starts_on => set({ ...draft, dates: { ...draft.dates, starts_on } })} />
      <TemporalField locale={locale} label="Campus term ends" mode="date" value={draft.dates.ends_on} disabled={locked || stale}
        onChange={ends_on => set({ ...draft, dates: { ...draft.dates, ends_on } })} />
    </> : null}
    {dirty && invalid ? <Notice tone="warning" message="Choose a start and end within the institution term." /> : null}
    {stale ? <><Notice tone="warning" message="The current term dates changed. Reload them before saving." />
      <ControlButton title="Load current term dates" disabled={locked} onPress={() => dirty ?
        Alert.alert('Discard these dates?', 'Load the saved term dates and clear your edits.', [
          { text: 'Keep editing', style: 'cancel' }, { text: 'Load dates', onPress: refresh },
        ]) : refresh()} /></> : null}
    <Button title="Review campus dates" disabled={locked || stale || !dirty || invalid} onPress={() => {
      Alert.alert(`Save term dates for ${campusName}?`, active ? datesLabel(active) : 'This campus will follow the institution term.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Save dates', onPress: () => {
          void writer.run({ operation: 'campusTermWindow', method: 'PUT', resource, body: {
            expected_revision: basis.revision, expected_term_revision: basis.term_revision, override: active,
          } }).then(result => { if (result) refresh(); });
        } },
      ]);
    }} />
  </>;
}
