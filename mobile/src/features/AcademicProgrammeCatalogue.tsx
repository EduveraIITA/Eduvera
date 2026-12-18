import { useState } from 'react';
import { randomUUID } from 'expo-crypto';
import type { AcademicProgramme, AcademicProgrammeCatalogue } from '../../../packages/contracts/src/wire/features/learning/programmeApi';
import { useSession } from '../auth/SessionProvider';
import { canRetainScopedRead } from "../lib/scoped-read-policy";
import { useApi } from '../lib/query';
import { academicDisplayContext, academicSetupStartHref, academicSetupTerms, institutionPresentationPath, isAcademicSetupReturn } from '../lib/academic-setup-entry';
import type { InstitutionPresentation, InstitutionTerminology } from '../../../packages/contracts/src/institution-first-setup';
import { displayLanguage, previewWorkspaceDate, terminologyFields, terminologyOverrides } from '../lib/institution-first-setup';
import { AcademicTerminologyFields } from './setup/AcademicTerminologyFields';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { SetupCommandStatus, useSetupCommand, type SetupWriter } from './SetupCommand';
import { academicProgrammeFieldsValid } from './SetupCommandPolicy';
import type { AcademicCalendarDefaultChange } from '../../../packages/contracts/src/academic-calendar';
import { sameCalendarDefaultChange } from '../lib/academic-calendar-default';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { AcademicCalendarDefaultFields } from './setup/AcademicCalendarDefaultFields';

const coursesHref = '/areas/messages/assignments?view=courses';
const programmesHref = '/areas/messages/assignments?view=programmes';
type Draft = Pick<AcademicProgramme, 'code' | 'name' | 'award' | 'department_id'> & {
  terminology: InstitutionTerminology; formatLocale: string; calendarId: string; calendarChange: AcademicCalendarDefaultChange | null;
};

export function AcademicProgrammeCatalogueScreen({ href, onNavigate }: { href: string; onNavigate(href: string): void }) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <ProgrammeWorkspace key={scopeKey} schoolId={schoolId} href={href} onNavigate={onNavigate} /> : <Page title="Programmes"><Empty title="Choose an institution" /></Page>;
}

function ProgrammeWorkspace({ schoolId, href, onNavigate }: { schoolId: string; href: string; onNavigate(href: string): void }) {
  const query = useApi<AcademicProgrammeCatalogue>('/api/v1/learning/offerings/programmes/');
  const preferences = useApi<InstitutionPresentation>(query.data?.supports_programme_terminology && !query.isError ? institutionPresentationPath(schoolId) : null);
  const inherited = preferences.isSuccess && !preferences.isError ? academicSetupTerms(academicDisplayContext(preferences.data, schoolId)) : undefined;
  const writer = useSetupCommand(schoolId, href);
  const navigation = useCampusNavigation(href);
  const params = new URLSearchParams(href.split('?')[1]), edit = params.get('programme');
  const academicOrigin = isAcademicSetupReturn(href);
  const intakePath = '/areas/people/participants?view=groups&edit=create_intake&from_academic_start=1';
  const continueIntake = academicOrigin && params.getAll('then').length === 1 && params.get('then') === 'intake' && edit === 'new';
  const fromSetupList = academicOrigin ? programmesHref + '&from_academic_start=1' : programmesHref;
  const data = query.data?.school_id === schoolId ? query.data : undefined;
  const selected = data?.programmes.find(item => item.id === edit);
  return <Page title={edit === 'new' ? 'Add programme' : selected?.name ?? 'Programmes'} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <ScreenBack preferFallback title={continueIntake ? 'Programme intake' : academicOrigin ? (edit ? 'Programmes' : 'Academic setup') : edit ? 'Programmes' : 'Courses'}
      fallbackHref={continueIntake ? intakePath : edit ? fromSetupList : academicOrigin ? academicSetupStartHref : coursesHref} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />
    {query.isPending ? <Loading /> : !data || !canRetainScopedRead(data, query.error) ? <Empty title="Programme access could not load" message={query.error?.message} onRetry={() => void query.refetch()} />
      : <>{query.isError ? <Notice tone="warning" message="Refresh the programme catalogue before saving." /> : null}
        {edit ? selected || edit === 'new'
          ? <ProgrammeEditor key={edit} initial={selected} data={data} writer={writer} inherited={inherited}
            institutionLocale={preferences.data?.locale ?? null} locked={query.isError} onDone={() => navigation.complete(continueIntake ? intakePath : fromSetupList)} />
          : <Empty title="This programme is unavailable" />
          : <><Button title="Add programme" disabled={writer.locked || query.isError} onPress={() => onNavigate(fromSetupList + '&programme=new')} />
            {data.programmes.length ? <ListGroup inset>
              {data.programmes.map((item, index) => <Row key={item.id} title={item.name}
                detail={[item.code, item.award, item.department_name].filter(Boolean).join(' · ')} variant="plain" separator={index > 0}
                onPress={() => onNavigate(fromSetupList + '&programme=' + item.id)} />)}
            </ListGroup> : <Empty title="No programmes yet" />}</>}
      </>}
  </Page>;
}

function ProgrammeEditor({ initial, data, writer, inherited, institutionLocale, locked, onDone }: {
  institutionLocale: string | null;
  initial?: AcademicProgramme; data: AcademicProgrammeCatalogue; writer: SetupWriter; inherited?: InstitutionTerminology | undefined; locked: boolean; onDone(): void;
}) {
  const [id] = useState(() => initial?.id ?? randomUUID());
  const [basis, setBasis] = useState(initial), [draft, setDraft] = useState<Draft>(() => fieldsFrom(initial));
  const latest = basis ? data.programmes.find(item => item.id === id) : undefined;
  const stale = !!basis && latest?.revision !== basis.revision;
  const terminology = terminologyOverrides(draft.terminology);
  const terminologyChanged = JSON.stringify(terminology) !== JSON.stringify(terminologyOverrides(basis?.terminology ?? {}));
  const formatChanged = data.supports_programme_format_locale && draft.formatLocale !== (basis?.format_locale ?? '');
  const calendarChanged = !!data.named_calendars && draft.calendarId !== (basis?.default_calendar_id ?? '');
  const scheduleChanged = data.supports_scheduled_calendar_defaults && !sameCalendarDefaultChange(draft.calendarChange, basis?.calendar_default_change ?? null);
  const formatChoices = [...new Set([institutionLocale, 'en-AU', 'en-GB', 'en-IN', 'en-US', 'en-CA', draft.formatLocale].filter((value): value is string => !!value))];
  const values = { code: draft.code.trim().toUpperCase(), name: draft.name.trim(), award: draft.award.trim(), department_id: draft.department_id,
    ...(data.supports_programme_terminology && terminologyChanged ? { terminology } : {}),
    ...(formatChanged ? { format_locale: draft.formatLocale || null } : {}),
    ...(calendarChanged ? { default_calendar_id: draft.calendarId || null } : {}),
    ...(scheduleChanged ? { calendar_default_change: draft.calendarChange } : {}) };
  const dirty = JSON.stringify(draft) !== JSON.stringify(fieldsFrom(basis));
  const disabled = locked || writer.locked || stale;
  useScreenExitGuard({ dirty: dirty && !writer.pending, message: 'Discard these unsaved programme details?' });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(old => ({ ...old, [key]: value }));
  return <Section title="Programme details">
    <Field label="Programme name" placeholder="e.g. Computer Science" value={draft.name} editable={!disabled} maxLength={120} onChangeText={value => set('name', value)} />
    <Field label="Programme code" placeholder="e.g. CS-BTECH" value={draft.code} editable={!disabled && !basis} maxLength={80} autoCapitalize="characters" onChangeText={value => set('code', value)} />
    <Field label="Degree or award · optional" placeholder="e.g. Bachelor of Technology" value={draft.award} editable={!disabled} maxLength={100} onChangeText={value => set('award', value)} />
    <ChoiceMenu label="Department" showLabel value={draft.department_id ?? ''} disabled={disabled}
      options={[{ value: '', label: 'No department' }, ...data.departments.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => set('department_id', value || null)} />
    {data.named_calendars?.length ? <ChoiceMenu showLabel wrapSelectedLabel label="Default academic calendar" value={draft.calendarId} disabled={disabled}
      options={[{ value:'', label:'Use institution calendar' }, ...data.named_calendars.map(item => ({ value:item.id, label:item.name }))]}
      onChange={value => set('calendarId', value)} /> : null}
    {data.supports_scheduled_calendar_defaults && data.named_calendars?.length ? <AcademicCalendarDefaultFields
      calendars={data.named_calendars} change={draft.calendarChange} disabled={disabled} onChange={value => set('calendarChange', value)} /> : null}
    {data.supports_programme_terminology ? <AcademicTerminologyFields values={draft.terminology} inherited={inherited} disabled={disabled}
      onChange={value => set('terminology', value)} /> : null}
    {data.supports_programme_format_locale ? <Disclosure title="Regional format">
      <ChoiceMenu showLabel label="Date and number format" value={draft.formatLocale} disabled={disabled}
        options={[{ value: '', label: 'Use institution default' }, ...formatChoices.map(value => ({ value, label: displayLanguage(value) }))]}
        onChange={value => set('formatLocale', value)} />
      <Notice variant="plain" message={previewWorkspaceDate(draft.formatLocale || institutionLocale)} />
    </Disclosure> : null}
    {stale && latest ? <><Notice tone="warning" message="The programme changed while you were editing." />
      <ControlButton title="Load saved programme" disabled={writer.locked} onPress={() => Alert.alert('Discard these edits?', 'Load the current programme details.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Load details', onPress: () => { setBasis(latest); setDraft(fieldsFrom(latest)); } },
      ])} /></> : null}
    <Button title="Review programme" disabled={disabled || !dirty || !academicProgrammeFieldsValid(values)} onPress={() => {
      const department = data.departments.find(item => item.id === values.department_id);
      const changedTerms = terminologyChanged ? terminologyFields.flatMap(({ key, label }) =>
        terminology[key] !== basis?.terminology?.[key] ? [`${label} → ${terminology[key] ?? inherited?.[key] ?? 'Institution wording'}`] : []) : [];
      const calendar = data.named_calendars?.find(item => item.id === draft.calendarId);
      const scheduled = draft.calendarChange;
      const next = data.named_calendars?.find(item => item.id === scheduled?.calendar_id);
      Alert.alert(`Save ${values.name}?`, [[values.code, values.award, department?.name].filter(Boolean).join(' · '), ...changedTerms,
        ...(formatChanged ? [`Regional format → ${draft.formatLocale ? displayLanguage(draft.formatLocale) : 'Institution default'}`] : []),
        ...(calendarChanged ? [`Calendar for new courses → ${calendar?.name ?? 'Institution calendar'}`] : []),
        ...(scheduleChanged ? [scheduled ? `${next?.name ?? 'Institution calendar'} from ${workspaceDateLabel(scheduled.effective_on, { locale: draft.formatLocale || institutionLocale })}` : 'Remove the scheduled calendar change'] : [])].join('\n'), [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Save programme', onPress: () => {
          void writer.run({ operation: 'academicProgramme', resource: id, method: 'PUT', body: { ...values, expected_revision: basis?.revision ?? 0 } })
            .then(result => {
              if (!result) return;
              setBasis(result as AcademicProgramme);
              setDraft(fieldsFrom(result as AcademicProgramme));
              onDone();
            });
        } },
      ]);
    }} />
  </Section>;
}

function fieldsFrom(source?: AcademicProgramme): Draft {
  return { code: source?.code ?? '', name: source?.name ?? '', award: source?.award ?? '', department_id: source?.department_id ?? null,
    terminology: terminologyOverrides(source?.terminology ?? {}), formatLocale: source?.format_locale ?? '', calendarId: source?.default_calendar_id ?? '',
    calendarChange: source?.calendar_default_change ?? null };
}
