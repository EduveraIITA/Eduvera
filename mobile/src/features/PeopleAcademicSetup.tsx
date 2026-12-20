import type { InstitutionPresentation } from '../../../packages/contracts/src/institution-first-setup';
import type { AcademicCalendarRecord } from '../../../packages/contracts/src/institution';
import { nativeCalendarValidDate } from '../lib/native-calendar';
import { campusPlacementReturn } from '../lib/campus-placement-route';
import { CampusTermWindows } from './CampusTermWindows';
import { AcademicClassMatrix } from './AcademicClassMatrix';
import { acceptedClassMatrix, classMatrixEndpoint, classMatrixRefreshPath } from '../lib/class-matrix';
import { campusPlaceLabel } from '../lib/campus-place-label';
import { academicYearLabel } from '../lib/academic-year';
import { AcademicSubjectAppearance, academicSubjectAppearanceLabel } from './AcademicSubjectAppearance';
import { countLabel, workspaceDateLabel } from '../lib/workspace-labels';
import { DiscardRetainedPeopleReview } from './people/DiscardRetainedPeopleReview';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { isCampusHomeRoomKind, type ClassSection, type InstitutionSetup, type Subject, type Term } from '../../../packages/contracts/src/institution';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { acceptedAcademicCatalogue, academicFieldLabels, academicCatalogueEndpoint, academicCatalogueFields, academicCatalogueInput, academicCatalogueKinds, academicCatalogueMatches, academicCatalogueName, academicCatalogueRead, academicCatalogueRefreshPath, academicCatalogueRows, academicPeriodKinds, catalogueCalendarId, academicCatalogueUsage, academicCatalogueUsageScope, academicCatalogueUuid, type AcademicCatalogue, type AcademicCatalogueKind, type AcademicCatalogueRow, type AcademicCatalogueValues } from '../lib/people-academic-catalogue';
import { peopleAcademicHref } from '../lib/people-academic-classes';
import { academicDisplayContext, academicSetupEntries, academicSetupRecords, academicSetupTerms, academicSetupStartHref, institutionPresentationPath, isAcademicSetupReturn, type AcademicDisplayContext } from '../lib/academic-setup-entry';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { ClockField } from '../ui/ClockField';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';

type Props = { href: string; onNavigate: (href: string) => void };
const singular: Record<AcademicCatalogueKind, string> = { terms: 'term', classes: 'class', subjects: 'subject', calendars: 'calendar' };
const defaultCaption: Record<AcademicCatalogueKind, string> = { terms: 'Terms', classes: 'Classes', subjects: 'Subjects', calendars: 'Calendars' };
function dailyPlanReturn(href: string) {
  const params = new URLSearchParams(href.split('?')[1] ?? '');
  const date = params.get('from_daily_plan_date'), classId = params.get('academic_edit');
  if (params.getAll('academic_catalog').length !== 1 || params.get('academic_catalog') !== 'classes'
    || params.getAll('academic_edit').length !== 1 || !academicCatalogueUuid(classId)
    || params.getAll('from_daily_plan_date').length !== 1 || !date || !nativeCalendarValidDate(date)) return null;
  return '/areas/timetable/planning/day?' + new URLSearchParams({ date, class: classId });
}

function metadata(kind: AcademicCatalogueKind, row: AcademicCatalogueRow, campusSetup?: InstitutionSetup, terms: readonly Term[] = [], locale?: string | null) {
  if (kind === 'calendars') return '';
  if (kind === 'terms') {
    const term = row as Term, type = term.calendar_id && term.period_kind ? academicPeriodKinds[term.period_kind] : null;
    const when = `${workspaceDateLabel(term.starts_on, { locale })} – ${workspaceDateLabel(term.ends_on, { locale })}`;
    const status = term.is_active ? 'Active' : 'Inactive';
    const attendance = term.period_kind === 'intake' || term.period_kind === 'grading' ? '' : `Attendance minimum ${Number(term.attendance_threshold)}% · `;
    return `${[type, term.academic_year, when].filter(Boolean).join(' · ')}\n${attendance}${status}`;
  }
  if (kind === 'classes') {
    const cls = row as ClassSection;
    const current = campusSetup?.classes.find(item => item.id === cls.id);
    const room = current?.home_space_name ?? (current?.campus_id ? 'No fixed room' : cls.room_number || 'No fixed room');
    const shift = cls.cohort_kind === 'coaching_batch' && cls.shift_starts_at && cls.shift_ends_at
      ? `${cls.shift_starts_at.slice(0, 5)}–${cls.shift_ends_at.slice(0, 5)}` : '';
    const term = terms.find(item => item.id === cls.planning_term_id);
    return [cls.academic_year, term?.name, cls.cohort_kind === 'coaching_batch' ? 'Coaching batch' : cls.board, shift, room].filter(Boolean).join(' · ');
  }
  const subject = row as Subject; return `${subject.code} · ${subject.short_name}`;
}

export function PeopleAcademicSetup(props: Props) {
  const session = useSession(), manifest = useApi<unknown>(session.schoolId ? '/api/v1/workspace' : null);
  const currentScope = useMemo(() => {
    if (!manifest.data || !session.user || !session.schoolId) return null;
    try {
      return assertWorkspaceManifestContext(normalizeWorkspaceManifest(manifest.data),
        { actorUserId: session.user.id, institutionId: session.schoolId, environment: session.environment });
    } catch { return null; }
  }, [manifest.data, session.user?.id, session.schoolId, session.environment]);
  const canOpenSetup = currentScope?.more.setup.some(item => item.key === 'institution') ?? false;
  const params = new URLSearchParams(props.href.split('?')[1] ?? ''), school = params.get('school');
  if (!session.schoolId || !session.user) return <Page title="Academic structure"><Empty title="Choose a campus" /></Page>;
  if (params.getAll('school').length > 1 || school && school !== session.schoolId) return <Page title="Academic structure"><Empty title="This setup link belongs to another campus" message="Select its campus explicitly before opening setup." /></Page>;
  if (session.environment.unavailable) return <Page title="Academic structure"><Empty title="Simulation is unavailable" /></Page>;
  if (manifest.isPending) return <Page title="Academic structure"><Loading /></Page>;
  if (manifest.isSuccess && currentScope && !canOpenSetup) {
    return <Page title="Academic structure"><Empty title="Academic setup is unavailable with your current access"
      message="Ask an institution administrator if you need to manage academic records." /></Page>;
  }
  if (!canOpenSetup || !canRetainScopedRead(currentScope, manifest.error)) {
    return <Page title="Academic structure"><Empty title="Academic setup access could not be confirmed"
      message={manifest.error?.message} onRetry={() => void manifest.refetch()} /></Page>;
  }
  return <AcademicCatalogueWorkspace key={session.scopeKey} {...props} schoolId={session.schoolId} manifestCurrent={manifest.isSuccess}
    onRefreshAccess={() => void manifest.refetch()} />;
}

function AcademicCatalogueWorkspace({ href, onNavigate, schoolId, manifestCurrent, onRefreshAccess }: Props & { schoolId: string; manifestCurrent: boolean; onRefreshAccess: () => void }) {
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), navigation = useCampusNavigation(href), params = new URLSearchParams(href.split('?')[1] ?? '');
  const kind = (params.get('academic_catalog') ?? 'terms') as AcademicCatalogueKind, edit = params.get('academic_edit'), readPath = academicCatalogueRead(schoolId), query = useApi<AcademicCatalogue>(readPath);
  const calendarId = params.get('calendar_id');
  const start = params.getAll('start').length === 1 && params.get('start') === '1' && !params.has('academic_catalog') && !params.has('academic_edit');
  const fromAcademicStart = isAcademicSetupReturn(href);
  const topologyPath = `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`;
  const preferenceQuery = useApi<InstitutionPresentation>(manifestCurrent ? institutionPresentationPath(schoolId) : null);
  const olderServer = (preferenceQuery.error as { status?: number } | null)?.status === 404;
  const needsTopology = manifestCurrent && (kind === 'classes' && !start || olderServer);
  const campusQuery = useApi<InstitutionSetup>(needsTopology ? topologyPath : null);
  const campusSetup = campusQuery.isSuccess && !campusQuery.isError && campusQuery.data?.school?.id === schoolId
    && Array.isArray(campusQuery.data.campuses) && Array.isArray(campusQuery.data.spaces) && Array.isArray(campusQuery.data.classes)
    ? campusQuery.data : undefined;
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [saved, setSaved] = useState<{ row: AcademicCatalogueRow; kind: AcademicCatalogueKind } | null>(null), opened = useRef<{ key: string; row?: AcademicCatalogueRow } | null>(null);
  const [matrixResult, setMatrixResult] = useState<ReturnType<typeof acceptedClassMatrix> | null>(null);
  const [attemptedHref, setAttemptedHref] = useState<string | null>(null);
  useEffect(() => { setAttemptedHref(null); }, [href]);
  const captureOperation = useOperationContext(JSON.stringify([href,schoolId,kind,edit]));
  const writer = useNativePendingAction<unknown>({ domain: 'people', ownerHref: href, refreshPath: readPath,
    scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, resolveRefreshPath: (value, action) => action.source?.kind === 'academic_catalog_class_matrix'
      ? classMatrixRefreshPath(value, action) : academicCatalogueRefreshPath(value, action), captureOperation,
    accepted: async (value, assertCurrent, action) => {
      const isMatrix = action.source?.kind === 'academic_catalog_class_matrix';
      const matrix = isMatrix ? acceptedClassMatrix(value, action) : null;
      const result = isMatrix ? null : acceptedAcademicCatalogue(value, action);
      assertCurrent();
      const latest = result?.data ?? await apiFetch<AcademicCatalogue>(readPath);
      assertCurrent();
      if (!academicCatalogueMatches(latest, schoolId)) throw new Error('The current academic catalogue could not be refreshed. Your exact saved receipt is retained.');
      cache.setQueryData(['campus', scopeKey, readPath], latest);
      await cache.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' });
      if (matrix?.placed || result?.row && 'initial_placement' in result.row) {
        assertCurrent();
        await cache.refetchQueries({ queryKey: ['campus', scopeKey, topologyPath], exact: true, type: 'active' }, { throwOnError: true });
      }
      assertCurrent();
      if (result) setSaved({ row: result.row, kind: result.kind });
      if (matrix) setMatrixResult(matrix);
    },
  });
  const placement = campusPlacementReturn(href, 'classes');
  const dailyReturn = dailyPlanReturn(href);
  useEffect(() => {
    if (saved && !writer.action && !writer.busy) navigation.complete(dailyReturn ?? placement?.href ?? peopleAcademicHref(href, { academic_catalog: saved.kind, academic_edit: '', calendar_id: catalogueCalendarId(saved.row) ?? '' }));
  }, [saved, writer.action, writer.busy, placement?.href, dailyReturn, navigation.complete, href]);
  const valid = academicCatalogueKinds.includes(kind) && params.getAll('academic_catalog').length <= 1 && params.getAll('academic_edit').length <= 1 && params.getAll('calendar_id').length <= 1 && (calendarId === null || academicCatalogueUuid(calendarId) && (kind === 'terms' || kind === 'classes')) && (!edit || edit === 'new' || kind === 'terms' && edit === 'campus-windows' || kind === 'classes' && edit === 'matrix' || academicCatalogueUuid(edit));
  if (!valid) return <Page title="Academic structure"><Empty title="This academic catalogue link is incomplete" /><Button title="Open academic structure" onPress={() => onNavigate(peopleAcademicHref(href, { academic_catalog: 'terms', academic_edit: '', calendar_id: '' }))} /></Page>;
  const data = academicCatalogueMatches(query.data, schoolId) ? query.data : null, authority = manifestCurrent && query.isSuccess && !query.isError;
  const supportsCalendars = Array.isArray(data?.calendars);
  const directRow = data?.[kind]?.find(item => item.id === edit)
    ?? (kind === 'terms' || kind === 'classes' ? data?.named_academics?.[kind].find(item => item.id === edit) : undefined);
  const selectedId = calendarId ?? catalogueCalendarId(directRow);
  const selectedCalendar = data?.calendars?.find(item => item.id === selectedId);
  const unavailableCalendar = !!selectedId && (!selectedCalendar || !data?.named_academics);
  const row = directRow && catalogueCalendarId(directRow) === selectedId ? directRow : undefined;
  const scopedRows = data ? academicCatalogueRows(data, kind, selectedId) : [];
  const scopedTerms = (data ? academicCatalogueRows(data, 'terms', selectedId) : []) as readonly Term[];
  if (!edit) opened.current = null;
  const editorKey = `${kind}:${edit}:${selectedId ?? ''}`;
  if (data && !unavailableCalendar && (kind !== 'calendars' || supportsCalendars) && edit && (edit === 'new' || row)
    && opened.current?.key !== editorKey) opened.current = { key: editorKey, row };
  const visibleError = (writer.locked || attemptedHref === href) ? writer.error : '';
  const pending = <><DiscardRetainedPeopleReview writer={writer} />{visibleError ? <Notice tone={writer.action?.phase === 'accepted' ? 'success' : 'warning'} message={visibleError} /> : null}{writer.obsolete ? <Button title="Review current academic records" disabled={query.isRefetching} onPress={() => { const assertCurrent = captureOperation(); void query.refetch().then(result => { assertCurrent(); if (!result.isError && academicCatalogueMatches(result.data, schoolId)) { writer.reviewed(); onRefreshAccess(); } }).catch(() => {}); }} /> : null}{writer.resumeHref ? <Button title="Return to retained People action" kind="secondary" onPress={() => onNavigate(writer.resumeHref!)} /> : writer.action ? <><Notice message={writer.action.replayPolicy === 'same_request' ? 'Your exact catalogue change is securely retained. Recover it to confirm the saved result without creating a duplicate.' : 'This older request has no exact receipt. Saved records can be inspected; campus support must resolve it before another write.'} /><Button title={writer.action.phase === 'accepted' ? 'Confirm saved academic record' : writer.action.replayPolicy === 'same_request' ? 'Recover catalogue change' : 'Inspect current academic records'} busy={writer.busy} onPress={() => void writer.recover()} /></> : null}</>;
  const refresh = () => {
    onRefreshAccess();
    void query.refetch();
    if (manifestCurrent) void preferenceQuery.refetch();
    if (needsTopology) void campusQuery.refetch();
  };
  const presentation = preferenceQuery.isSuccess && !preferenceQuery.isError
    ? academicDisplayContext(preferenceQuery.data, schoolId)
    : olderServer ? campusSetup?.school : undefined;
  const terms = academicSetupTerms(presentation);
  const locale = presentation?.operating_locale;
  const caption = {
    ...defaultCaption,
    ...(terms?.subject && terms.subject !== 'Subject' ? { subjects: terms.subject } : {}),
    ...(terms?.academic_period && terms.academic_period !== 'Term' ? { terms: terms.academic_period } : {}),
  };
  const recordKind = kind === 'subjects' ? terms?.subject ?? 'subject'
    : kind === 'terms' ? selectedId ? 'period' : terms?.academic_period ?? 'term' : singular[kind];
  if (start) {
    const entries = academicSetupEntries(presentation?.education_modes ?? [], data?.supports_coaching_batches === true, terms);
    const rows = (items: typeof entries.recommended | ReturnType<typeof academicSetupRecords>) => <ListGroup inset borderless>
      {items.map((item, index) => <Row key={item.key} title={item.title} variant="plain" icon={item.icon}
        detail={'detail' in item ? item.detail : undefined} separator={index > 0}
        onPress={authority && !writer.locked ? () => onNavigate(item.href) : undefined} />)}
    </ListGroup>;
    return <Page title="Academic setup" refreshing={query.isRefetching} onRefresh={refresh} avoidDockOverlap>
      <ScreenBack title="Institution" preferFallback fallbackHref="/more/setup/institution" disabled={writer.busy} />
      {pending}
      {query.isPending ? <Loading /> : !authority ? <Empty title="Academic setup access could not be confirmed"
        message={query.error?.message} onRetry={refresh} /> : <>
        <Section title="Set up what you teach">{rows(entries.recommended)}</Section>
        {entries.other.length ? <Disclosure title="Other ways to organise learning">{rows(entries.other)}</Disclosure> : null}
        <Section title="Reuse existing records">{rows(academicSetupRecords(terms))}</Section>
      </>}
    </Page>;
  }
  if (unavailableCalendar && data) return <Page title="Academic structure">
    {pending}<Empty title="This academic calendar is unavailable" />
    <Button title="Open institution calendar" disabled={writer.locked} onPress={() => onNavigate(peopleAcademicHref(href, { calendar_id:'', academic_edit:'' }))} />
  </Page>;
  const teachingTerms = scopedTerms.filter(term => term.period_kind === undefined || term.period_kind === 'teaching')
    .map(term => ({ ...term, calendar_name: selectedCalendar?.name }));
  if (edit === 'campus-windows' && data && kind === 'terms') {
    return <CampusTermWindows schoolId={schoolId} terms={teachingTerms} href={href} locked={writer.locked || !authority} />;
  }
  const supportsMatrix = data?.supports_class_matrix && (!selectedId || data.supports_named_class_matrix);
  if (edit === 'matrix' && data && supportsMatrix) {
    const back = peopleAcademicHref(href, { academic_edit: '' });
    return <AcademicClassMatrix data={data} calendar={selectedCalendar} campusSetup={campusSetup} pending={pending}
      locked={writer.locked || !authority} busy={writer.busy} retained={!!writer.action} saved={matrixResult}
      backHref={back} onClose={() => navigation.complete(back)} onSave={values => {
        setAttemptedHref(href);
        const catalogId = randomUUID();
        void writer.run({ endpoint: classMatrixEndpoint(schoolId), body: { ...values, catalog_id: catalogId },
          serverKey: 'command_id', replayPolicy: 'same_request',
          source: { kind: 'academic_catalog_class_matrix', sourceId: catalogId, revision: 0 } });
      }} />;
  }
  const placementCalendars = kind === 'classes' && edit === 'new' && placement && data?.named_academics
    ? data.calendars : undefined;
  const editorTerms = placementCalendars?.length
    ? [...(data?.terms ?? []), ...(data?.named_academics?.terms ?? [])] as readonly Term[]
    : scopedTerms;
  if (edit && opened.current?.key === editorKey) return <AcademicCatalogueEditor key={editorKey} {...{ href, onNavigate, schoolId, kind, writer, pending, authority, campusSetup, presentation }} supportsCoaching={data?.supports_coaching_batches === true} calendar={selectedCalendar} placementCalendars={placementCalendars} planningTerms={data?.supports_class_planning_term ? editorTerms : undefined} onRefresh={refresh} refreshing={query.isRefetching} initial={opened.current.row} latest={row} saved={!!saved} onSave={(values, basis) => { setAttemptedHref(href); const id = basis?.id ?? randomUUID(); return writer.run({ endpoint: academicCatalogueEndpoint(schoolId, kind, basis?.id), method: basis ? 'PATCH' : 'POST', body: { ...values, catalog_id: id }, serverKey: 'command_id', replayPolicy: 'same_request', source: { kind: `academic_catalog_${kind}`, sourceId: id, revision: basis?.revision ?? 0 } }); }} />;
  const fromEnrollment = params.getAll('from_enrollment').length === 1 && params.get('from_enrollment') === '1';
  const visible = scopedRows.filter(item => `${academicCatalogueName(kind, item)} ${metadata(kind, item, campusSetup, scopedTerms, locale)}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())), pages = Math.max(1, Math.ceil(visible.length / 20)), currentPage = Math.min(page, pages);
  return <Page title={kind === 'calendars' ? "Academic calendars" : "Academic structure"} refreshing={query.isRefetching} onRefresh={refresh} avoidDockOverlap>
    {kind === 'calendars' ? <ScreenBack title={caption.terms} preferFallback disabled={writer.busy} fallbackHref={peopleAcademicHref(href, { academic_catalog: 'terms', academic_edit: '' })} /> : <ScreenBack title={placement?.title ?? (fromEnrollment ? 'Back to enrollment' : fromAcademicStart ? 'Academic setup' : 'Back to campus setup')} preferFallback={!!placement || fromEnrollment || fromAcademicStart} disabled={writer.busy} fallbackHref={placement?.href ?? (fromEnrollment ? '/areas/people/records?create=student' : fromAcademicStart ? academicSetupStartHref : '/more/setup/institution')} />}{pending}
    {query.isPending ? <Loading /> : !data ? <Empty title="The academic catalogue could not load" message={query.error?.message} onRetry={() => void query.refetch()} /> : kind === 'calendars' && !supportsCalendars ? <Empty title="Calendar setup needs a server update" /> : <>
      {edit ? <Notice tone="warning" message="This academic record is no longer available. Select a current record before editing." /> : null}
      {saved ? <Notice tone="success" message={`${academicCatalogueName(saved.kind, saved.row)} saved and confirmed.`} /> : null}
      {kind !== 'calendars' ? <SegmentedControl label="Academic catalogue" value={kind} disabled={writer.locked} options={academicCatalogueKinds.flatMap(value => value === 'calendars' ? [] : [{ value, label: caption[value], count: academicCatalogueRows(data, value, selectedId).length }])} onChange={value => { setSearch(''); setPage(1); setSaved(null); onNavigate(peopleAcademicHref(href, { academic_catalog: value, academic_edit: '', calendar_id: value === 'subjects' ? '' : selectedId ?? '' })); }} /> : <Notice message="Use a named calendar for programmes with their own dates." />}
      {(kind === 'terms' || kind === 'classes') && data.named_academics && data.calendars?.length ? <ChoiceMenu showLabel
        label="Academic calendar" value={selectedId ?? ''} wrapSelectedLabel disabled={writer.locked}
        options={[{ value: '', label: 'Institution calendar' }, ...data.calendars.map(item => ({ value:item.id, label:item.name }))]}
        onChange={value => { setSearch(''); setPage(1); setSaved(null); onNavigate(peopleAcademicHref(href, { calendar_id:value, academic_edit:'' })); }} /> : null}
      {query.isError ? <Notice tone="warning" message="Current setup access could not be refreshed. Saved records remain visible; refresh before changing them." /> : null}
      {kind !== 'calendars' || data.calendars?.length ? <SearchField label={`Find ${caption[kind].toLocaleLowerCase()}`} placeholder={`Search ${caption[kind].toLocaleLowerCase()}`} value={search} onChangeText={value => { setSearch(value.slice(0, 120)); setPage(1); }} onClear={() => { setSearch(''); setPage(1); }} /> : null}
      <ControlButton title={kind === 'classes' && data.supports_coaching_batches ? 'Add class or batch' : `Add ${recordKind}`} kind="primary" disabled={writer.locked || !authority} onPress={() => { setSaved(null); onNavigate(peopleAcademicHref(href, { academic_edit: 'new' })); }} />
      {kind === 'terms' && supportsCalendars ? <ControlButton title="Academic calendars" disabled={writer.locked || !authority}
        onPress={() => { setSearch(''); setPage(1); setSaved(null); onNavigate(peopleAcademicHref(href, { academic_catalog: 'calendars', academic_edit: '', calendar_id: '' })); }} /> : null}
      {kind === 'terms' && teachingTerms.length ? <ControlButton title="Campus term windows" disabled={writer.locked || !authority}
        onPress={() => onNavigate(peopleAcademicHref(href, { academic_edit: 'campus-windows' }))} /> : null}
      {kind === 'classes' && supportsMatrix ? <ControlButton title="Add classes in bulk" disabled={writer.locked || !authority}
        onPress={() => { setMatrixResult(null); onNavigate(peopleAcademicHref(href, { academic_edit: 'matrix' })); }} /> : null}

      {kind === 'calendars' && !data.calendars?.length ? <Empty title="No named calendars yet" /> : <Section title={countLabel(visible.length, recordKind, kind === 'calendars' ? 'calendars' : 'records')}>{visible.length ? <ListGroup inset borderless={kind === 'calendars'}>{visible.slice((currentPage - 1) * 20, currentPage * 20).map((item, index) => <Row key={item.id} separator={index > 0} variant="plain" title={academicCatalogueName(kind, item)} detail={metadata(kind, item, campusSetup, scopedTerms, locale)} status={academicCatalogueUsage(kind, item).total ? `Counted records · ${academicCatalogueUsage(kind, item).total}` : undefined} statusTone="muted" onPress={() => { setSaved(null); onNavigate(peopleAcademicHref(href, { academic_edit: item.id })); }} />)}</ListGroup> : <Empty title={search ? 'No matching records' : `No records in ${caption[kind]} yet`} />}</Section>}
      {pages > 1 ? <View style={{ flexDirection: 'row', gap: 8 }}><ControlButton title="Previous records" disabled={currentPage <= 1} onPress={() => setPage(currentPage - 1)} /><ControlButton title={`More records · ${currentPage} of ${pages}`} disabled={currentPage >= pages} onPress={() => setPage(currentPage + 1)} /></View> : null}
    </>}
    {kind !== 'calendars' ? <ControlButton title="Courses & learning groups" disabled={writer.busy || !authority} onPress={() => onNavigate('/areas/messages/assignments?view=courses')} /> : null}
    {kind !== 'calendars' && !fromAcademicStart && !placement && !fromEnrollment ? <ControlButton title="Set up a programme, class or training group"
      disabled={writer.busy || !authority} onPress={() => onNavigate(academicSetupStartHref)} /> : null}
  </Page>;
}

function AcademicCatalogueEditor({ href, onNavigate, kind, initial, latest, writer, pending, onSave, saved, authority, onRefresh, refreshing, campusSetup, presentation, supportsCoaching, planningTerms, calendar, placementCalendars }: Props & { schoolId: string; campusSetup?: InstitutionSetup; presentation?: AcademicDisplayContext; supportsCoaching: boolean; planningTerms?: readonly Term[]; calendar?: AcademicCalendarRecord; placementCalendars?: readonly AcademicCalendarRecord[]; kind: AcademicCatalogueKind; initial?: AcademicCatalogueRow; latest?: AcademicCatalogueRow; writer: ReturnType<typeof useNativePendingAction<unknown>>; pending: React.ReactNode; onSave: (values: AcademicCatalogueValues, row?: AcademicCatalogueRow) => Promise<boolean>; saved: boolean; authority: boolean; onRefresh: () => void; refreshing: boolean }) {
  const startCohort = isAcademicSetupReturn(href) && kind === 'classes' && !initial
    ? new URLSearchParams(href.split('?')[1] ?? '').get('cohort') : null;
  const initialFields = (): AcademicCatalogueValues => {
    const fields = { ...academicCatalogueFields(kind, initial),
      ...(calendar && !initial ? { calendar_id: calendar.id, ...(kind === 'terms' ? { period_kind: 'teaching' } : {}) } : {}) };
    return supportsCoaching && startCohort === 'coaching_batch' ? { ...fields, cohort_kind: 'coaching_batch' } : fields;
  };
  const [basis, setBasis] = useState(initial), [values, setValues] = useState(initialFields), [reason, setReason] = useState(''), [review, setReview] = useState<{body:AcademicCatalogueValues;usageKey:string} | null>(null), [error, setError] = useState(''), restored = useRef(false);
  const placement = campusPlacementReturn(href, 'classes');
  const dailyReturn = dailyPlanReturn(href);
  const [campusChoice, setCampusChoice] = useState<string | null>(null), [roomChoice, setRoomChoice] = useState('');
  const coaching = kind === 'classes' && values.cohort_kind === 'coaching_batch';
  const displayTerms = academicSetupTerms(presentation);
  const period = displayTerms?.academic_period ?? 'Term';
  const subject = displayTerms?.subject ?? 'Subject';
  const recordLabel = kind === 'terms' && calendar ? 'period' : coaching ? 'coaching batch' : kind === 'terms' ? displayTerms?.academic_period ?? singular[kind]
    : kind === 'subjects' ? displayTerms?.subject ?? singular[kind] : singular[kind];
  const classTerm = kind === 'classes' ? (basis as ClassSection | undefined)?.planning_term_id : null;
  const chosenCalendar = values.calendar_id ?? null;
  const matchingTerms = planningTerms?.filter(term => (term.calendar_id ?? null) === chosenCalendar && academicYearLabel(term.academic_year) === academicYearLabel(String(values.academic_year ?? ''))
    && (term.period_kind === undefined || term.period_kind === 'teaching')
    && (term.is_active || term.id === classTerm)) ?? [];
  const termId = String(values.planning_term_id ?? '');
  const termSelectionStale = !!termId && termId !== classTerm && !matchingTerms.some(term => term.id === termId);

  const activeCampuses = campusSetup?.supports_class_creation_placement === true
    ? campusSetup.campuses.filter(campus => campus.status === 'active') : [];
  const selectedCampus = activeCampuses.find(campus => campus.id === (campusChoice ?? placement?.campusId ?? (activeCampuses.length === 1 ? activeCampuses[0]?.id : '')));
  const rooms = selectedCampus && selectedCampus.campus_type !== 'virtual'
    ? campusSetup?.spaces.filter(space => space.campus_id === selectedCampus.id && space.status === 'active' && isCampusHomeRoomKind(space.kind)) ?? []
    : [];
  const selectedRoom = rooms.find(room => room.id === roomChoice);
  const existingPlacement = campusSetup?.classes.find(item => item.id === basis?.id);
  const terminologyCampus = basis ? campusSetup?.campuses.find(campus => campus.id === existingPlacement?.campus_id) : selectedCampus;
  const roomLabel = terminologyCampus?.terminology?.home_room ?? displayTerms?.home_room ?? 'Home room';
  const existingRoom = campusSetup?.spaces.find(space => space.id === existingPlacement?.home_space_id);
  const back = dailyReturn ?? placement?.href ?? peopleAcademicHref(href, { academic_edit: '', calendar_id: calendar?.id ?? '' }), stale = !!basis && (!latest || latest.id !== basis.id || latest.revision !== basis.revision), blocked = writer.locked || stale || !authority;
  const currentBasis = basis && !stale ? latest : basis;
  const requiredFields = kind === 'terms' ? ['academic_year', 'name', 'starts_on', 'ends_on', 'attendance_threshold']
    : kind === 'classes' ? ['academic_year', 'grade', 'section'] : [];
  const requiredMissing = requiredFields.some(field => !String(values[field] ?? '').trim());
  const linked = academicCatalogueUsage(kind, currentBasis), requiresReview = !!basis && linked.total > 0;
  const usageKey = JSON.stringify(linked.details);
  useEffect(() => {
    if (restored.current || !writer.ready) return;
    restored.current = true;
    const action = writer.action;
    if (action?.ownerHref !== href || action.source?.kind !== `academic_catalog_${kind}` || action.payload.kind !== 'json') return;
    try {
      const body = JSON.parse(action.payload.body) as AcademicCatalogueValues;
      setValues(academicCatalogueFields(kind, body as unknown as AcademicCatalogueRow));
      setReason(String(body.change_reason ?? ''));
      if (kind === 'classes' && !basis) {
        setCampusChoice(typeof body.campus_id === 'string' ? body.campus_id : '');
        setRoomChoice(typeof body.home_space_id === 'string' ? body.home_space_id : '');
      }
      if (body.confirmed === true) setReview({body,usageKey});
    } catch { /* Secure journal validation owns unreadable storage. */ }
  }, [writer.ready, writer.action, href, kind, basis, usageKey]);
  useEffect(() => { if (writer.obsolete) setReview(null); }, [writer.obsolete]);
  const dirty = JSON.stringify(values) !== JSON.stringify(basis ? academicCatalogueFields(kind, basis) : initialFields()) || !!reason || !!campusChoice || !!roomChoice;
  useScreenExitGuard({ dirty: dirty && !writer.action && !saved, blocked: writer.busy, title: 'Leave academic record?', message: 'Unsaved catalogue details will be discarded.' });
  const set = (key: string, value: string | boolean) => { setValues(current => ({ ...current, [key]: value })); setReview(null); setError(''); };
  const setGroupType = (type: string) => {
    if (type === (values.cohort_kind ?? 'class')) return;
    setValues(current => ({
      ...current, cohort_kind: type, shift_starts_at: '', shift_ends_at: '',
    }));
    setReview(null); setError('');
  };
  const prepare = () => {
    if (blocked) return;
    try {
      if (termSelectionStale) throw new Error('Choose a term or semester from this academic year.');
      if (campusChoice && !selectedCampus || roomChoice && !selectedRoom) throw new Error('The campus or room changed. Review your selection.');
      const placement = kind === 'classes' && !basis && selectedCampus ? {
        campus_id: selectedCampus.id, ...(selectedRoom ? { home_space_id: selectedRoom.id } : {}),
      } : {};
      const body = academicCatalogueInput(kind, { ...values, ...placement }, currentBasis, requiresReview, requiresReview ? reason : '');
      setError('');
      if (requiresReview) setReview({body,usageKey});
      else void onSave(body, currentBasis);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the academic record.'); }
  };
  const proposal=review?.body, usageChanged=!!review && review.usageKey!==usageKey;
  const matchingCampus = campusSetup?.campuses.find(campus => campus.id === existingPlacement?.campus_id);
  const reviewFacts = Object.entries(proposal ?? {}).flatMap(([key, value]) => {
    if (key === 'shift_starts_at' || key === 'shift_ends_at' || key === 'cohort_kind' && !basis) return [];
    const label = coaching && key === 'grade' ? 'Course' : coaching && key === 'section' ? 'Batch' : academicFieldLabels[key];
    if (!label || kind === 'classes' && value === '') return [];
    const text = key === 'cohort_kind' ? coaching ? 'Coaching batch' : 'Class'
      : kind === 'subjects' && (key === 'icon' || key === 'color') ? academicSubjectAppearanceLabel(key, String(value))
      : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value) || 'Not set';
    return [{ label: key === 'room_number' ? 'Legacy room label' : label, value: text }];
  });
  if (proposal && Object.hasOwn(proposal, 'planning_term_id')) {
    reviewFacts.push({ label: 'Term or semester', value: proposal.planning_term_id
      ? matchingTerms.find(term => term.id === proposal.planning_term_id)?.name ?? 'Unavailable' : 'Clear saved term' });
  }
  if (proposal?.shift_starts_at && proposal.shift_ends_at) {
    reviewFacts.push({ label: 'Shift · campus time', value: `${proposal.shift_starts_at}–${proposal.shift_ends_at}` });
  } else if (kind === 'classes' && proposal?.cohort_kind && basis && (basis as ClassSection).shift_starts_at) {
    reviewFacts.push({ label: 'Shift', value: 'Clear saved shift' });
  }
  return <Page avoidDockOverlap title={`${basis ? 'Edit' : 'Add'} ${recordLabel}`} subtitle={placementCalendars?.length ? undefined : calendar?.name} onRefresh={onRefresh} refreshing={refreshing}>
    <ScreenBack preferFallback title={dailyReturn ? "Daily Plan" : placement?.title ?? (kind === 'calendars' ? "Calendars" : "Academics")} disabled={writer.busy} fallbackHref={back} />{pending}{error ? <Notice tone="danger" message={error} /> : null}{!authority ? <Notice tone="warning" message="Current setup access could not be confirmed. Your unsaved details are kept while the catalogue refreshes." /> : null}
    {stale ? <><Notice tone="warning" message="The saved record changed while you were editing. Your choices are kept until you review the current revision." />{latest ? <><Button title="Use current saved details" disabled={writer.locked} onPress={() => { setBasis(latest); setValues(academicCatalogueFields(kind, latest)); setReview(null); }} /><Button title="Keep my details and review current impact" kind="secondary" disabled={writer.locked} onPress={() => { setBasis(latest); setReview(null); }} /></> : null}</> : null}
    {proposal ? <Section title="Review linked changes">
      <Facts items={reviewFacts} />
      {termSelectionStale ? <Notice tone="warning" message="The reviewed term is unavailable. Edit details to choose a current term." /> : null}
      {usageChanged ? <Notice tone="warning" message="The linked records changed. Edit details and review the current impact before saving." /> : null}
      <Facts items={linked.details.map(item=>({label:item.label,value:String(item.count)}))} />
      <Notice tone="warning" message={`Changes appear immediately in these counted records. ${academicCatalogueUsageScope(kind)}`} />
      <Facts items={[{label:'Reason',value:String(proposal.change_reason)}]} />
      <Button title="Confirm linked changes" disabled={blocked || usageChanged || termSelectionStale}
        busy={writer.busy} onPress={() => { if (!blocked && !usageChanged && !termSelectionStale) void onSave(proposal, currentBasis); }} />
      <ControlButton title="Edit details" disabled={writer.locked} onPress={() => setReview(null)} />
    </Section> : <>
      {placementCalendars?.length ? <ChoiceMenu showLabel wrapSelectedLabel label="Academic calendar" value={String(chosenCalendar ?? '')}
        disabled={blocked} options={[{ value:'',label:'Institution calendar' }, ...placementCalendars.map(item=>({value:item.id,label:item.name}))]}
        onChange={value => {
          setValues(current => {
            const { calendar_id, planning_term_id, ...rest } = current;
            return { ...rest, ...(value ? { calendar_id:value } : {}) };
          });
          setError('');
        }} /> : null}
      {kind === 'terms' || kind === 'classes' ? <Field label="Academic year" value={String(values.academic_year)} placeholder="e.g. 2026 or 2026-27" maxLength={9} editable={!blocked && !basis} onChangeText={value => set('academic_year', value)} /> : null}
      {kind === 'calendars' ? <Field label="Calendar name" placeholder="e.g. Undergraduate" value={String(values.name)}
        maxLength={120} editable={!blocked} onChangeText={value => set('name', value)} /> : null}
      {kind === 'terms' && calendar ? basis
        ? <Facts items={[{ label: 'Period type', value: academicPeriodKinds[(basis as Term).period_kind ?? 'teaching'] }]} />
        : <ChoiceMenu label="Period type" showLabel value={String(values.period_kind)} disabled={blocked}
            options={Object.entries(academicPeriodKinds).map(([value,label]) => ({value,label}))} onChange={value => set('period_kind', value)} /> : null}
      {kind === 'terms' ? <><Field label={calendar ? 'Period name' : `${period} name`} placeholder="e.g. Semester 1" value={String(values.name)} maxLength={100} editable={!blocked} onChangeText={value => set('name', value)} /><TemporalField label="Starts on" mode="date" value={String(values.starts_on)} onChange={value => set('starts_on', value)} disabled={blocked} /><TemporalField label="Ends on" mode="date" value={String(values.ends_on)} onChange={value => set('ends_on', value)} disabled={blocked} />{!values.period_kind || values.period_kind === 'teaching' ? <Field label="Attendance minimum (%)" value={String(values.attendance_threshold)} keyboardType="decimal-pad" maxLength={6} editable={!blocked} onChangeText={value => set('attendance_threshold', value)} /> : null}<SegmentedControl label="Available for current operations" value={values.is_active ? 'active' : 'inactive'} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} disabled={blocked} onChange={value => set('is_active', value === 'active')} /></> : null}
      {kind === 'classes' ? <>
        {supportsCoaching ? <SegmentedControl label="Group type" value={String(values.cohort_kind ?? 'class')} disabled={blocked}
          options={[{ value: 'class', label: 'Class' }, { value: 'coaching_batch', label: 'Coaching batch' }]} onChange={setGroupType} /> : null}
        <Field label={coaching ? 'Course or exam' : 'Grade or year group'} placeholder={coaching ? 'e.g. JEE Main' : 'e.g. Grade 8'} value={String(values.grade)} maxLength={16} editable={!blocked} onChangeText={value => set('grade', value)} />
        <Field label={coaching ? 'Batch' : 'Section'} placeholder={coaching ? 'e.g. Weekend' : 'e.g. Section B'} value={String(values.section)} maxLength={16} editable={!blocked} onChangeText={value => set('section', value)} />
        {planningTerms ? <ChoiceMenu label="Term or semester · optional" showLabel value={termId}
          disabled={blocked} options={[{ value: '', label: 'No term selected' },
            ...(termId && !matchingTerms.some(term => term.id === termId) ? [{ value: termId, label: 'Selected term unavailable' }] : []),
            ...matchingTerms.map(term => ({ value: term.id, label: term.is_active ? term.name : `${term.name} · Inactive` })),
          ]} onChange={value => set('planning_term_id', value)} /> : null}
        {coaching ? <Section title="Shift · campus time">
          <ClockField label="Shift starts" rowLabel="Starts" value={String(values.shift_starts_at)} disabled={blocked} onChange={value => set('shift_starts_at', value)} />
          <ClockField label="Shift ends" rowLabel="Ends" value={String(values.shift_ends_at)} disabled={blocked} onChange={value => set('shift_ends_at', value)} />
          {values.shift_starts_at || values.shift_ends_at ? <ControlButton title="Clear shift" disabled={blocked}
            onPress={() => { set('shift_starts_at', ''); set('shift_ends_at', ''); }} /> : null}
        </Section> : <Field label="Board · optional" placeholder="e.g. CBSE, IB or a state board" value={String(values.board)} maxLength={100} editable={!blocked} onChangeText={value => set('board', value)} />}
        {basis ? <>
        {campusSetup ? <Section title="Campus location"><Facts items={[
          { label: 'Campus', value: matchingCampus?.name ?? 'Unplaced' },
          { label: roomLabel, value: existingRoom ? campusPlaceLabel(existingRoom, campusSetup.spaces) : 'No fixed room' },
        ]} /><ControlButton title="Change location in Campus Setup" disabled={writer.locked}
          onPress={() => onNavigate('/more/setup/institution/campus?' + new URLSearchParams({
            section: 'classes', class_id: basis.id, ...(matchingCampus ? { campus_id: matchingCampus.id } : {}),
          }))} /></Section> : null}
        {String(values.room_number) ? <Field label="Legacy room label" value={String(values.room_number)} maxLength={32}
          editable={!blocked} onChangeText={value => set('room_number', value)} /> : null}
      </> : campusSetup && activeCampuses.length ? <>
        <ChoiceMenu showLabel label="Campus" value={selectedCampus?.id ?? ''} disabled={blocked}
          options={[...(activeCampuses.length > 1 ? [{ value: '', label: 'Choose later' }] : []), ...activeCampuses.map(campus => ({ value: campus.id, label: campus.name }))]}
          onChange={id => { setCampusChoice(id); setRoomChoice(''); setReview(null); setError(''); }} />
        {selectedCampus && selectedCampus.campus_type !== 'virtual' ? <ChoiceMenu showLabel label={`${roomLabel} (optional)`} value={roomChoice} disabled={blocked}
          options={[{ value: '', label: 'No fixed room' }, ...rooms.map(room => ({ value: room.id, label: campusPlaceLabel(room, campusSetup.spaces) }))]}
          onChange={id => { setRoomChoice(id); setReview(null); setError(''); }} /> : null}
      </> : null}</> : null}
      {kind === 'subjects' ? <><Field label={`${subject} code`} value={String(values.code)} maxLength={16} editable={!blocked} autoCapitalize="characters" onChangeText={value => set('code', value)} /><Field label={`${subject} name`} value={String(values.name)} maxLength={100} editable={!blocked} onChangeText={value => set('name', value)} /><Field label="Short name" placeholder="e.g. NLC" value={String(values.short_name)} maxLength={40} editable={!blocked} onChangeText={value => set('short_name', value)} /><AcademicSubjectAppearance icon={String(values.icon)} color={String(values.color)} disabled={blocked} onIcon={value => set('icon', value)} onColor={value => set('color', value)} /></> : null}
      {basis && kind !== 'calendars' ? <Disclosure title={`Counted records · ${linked.total}`}><Facts items={linked.details.map(item => ({ label: item.label, value: String(item.count) }))} /><Notice message={`${academicCatalogueUsageScope(kind)} This record keeps its identity. Connected schedules and histories use updated details immediately.`} /></Disclosure> : null}
      {requiresReview ? <Field label="Reason for change" placeholder="e.g. Correcting an entry" value={reason} onChangeText={value => { setReason(value); setReview(null); }} multiline maxLength={240} editable={!blocked} /> : null}
      <Button title={requiresReview ? 'Review linked changes' : basis ? 'Save changes' : `Save ${recordLabel}`} disabled={blocked || requiredMissing} busy={writer.busy} onPress={prepare} />
    </>}
  </Page>;
}
