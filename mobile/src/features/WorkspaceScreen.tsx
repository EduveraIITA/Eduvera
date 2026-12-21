import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { workspaceClockLabel, workspaceDateLabel } from '../lib/workspace-labels';
import { countLabel } from '../lib/workspace-labels';
import { betaDestinationVisible, betaWorkspace } from '../lib/beta-availability';
import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MotionModal as Modal } from '../ui/Motion';
import DateTimePicker from '@react-native-community/datetimepicker';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { InfoIcon } from 'phosphor-react-native/src/icons/Info';
import { ClockIcon } from 'phosphor-react-native/src/icons/Clock';
import type { WorkspaceArea, WorkspaceEntry, WorkspaceManifest, WorkspaceView, WorkspaceWorkItem } from '../../../packages/contracts/src/workspace';
import type { ProgressiveWorkspace } from '../../../packages/contracts/src/onboarding';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { campusSelectionHref } from '../auth/auth-entry';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { useApi } from '../lib/query';
import { Button, Empty, LinkButton, ListGroup, Loading, Notice, Page, Row, SearchField, usePageScroll } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { dailyPriorityWork, workspaceDayAgenda, workCategoryLabel } from '../lib/workspace-day-presentation';
import { groupStartingAreas } from '../lib/onboarding-policy';
import { ScreenBack } from '../ui/BackNavigation';
import { workspaceWorkRecovery } from '../lib/workspace-work-recovery';
import { attendanceWorkDestination } from '../lib/attendance-work-destination';
import { Icon, iconForDestination } from '../ui/Icon';
import { AttentionDot, useNotificationTrail } from '../ui/NotificationTrail';
import { useTheme } from '../ui/theme';
import { themeRadii } from '../ui/theme-tokens';
import type { CampusSceneDirectory, CampusScenePublished } from '../../../packages/contracts/src/campus-scenes/contracts';
import { nativeCampusPublicationMatches } from '../lib/native-campus';
import { todayCampusAllowed, todayPublishedCampus } from '../lib/today-campus';
import { TodayCampusOverview, TodayCampusTrigger } from './campus/TodayCampusOverview';

interface WorkspaceScreenProps {
  view: WorkspaceView;
  onNavigate: (href: string) => void;
  selectedWorkId?: string | null;
  campusId?: string | string[] | undefined;
  campusContext?: string | string[] | undefined;
}

type Navigate = WorkspaceScreenProps['onNavigate'];
const titles: Record<WorkspaceView, string> = { today: 'Today', work: 'Work', areas: 'Areas', more: 'More' };

/** A workspace is visible only after matching all three server-confirmed scopes. */
export function WorkspaceScreen({ view, onNavigate, selectedWorkId, campusId: requestedCampus, campusContext }: WorkspaceScreenProps) {
  const { user, schoolId, environment, scopeKey } = useSession();
  const { colors } = useTheme();
  const showCampus = view === 'today' || view === 'work';
  const campusParams = new URLSearchParams();
  if (typeof requestedCampus === 'string') campusParams.set('campus_id', requestedCampus);
  if (typeof campusContext === 'string') campusParams.set('campus_context', campusContext);
  const campus = useWorkspaceCampusView(campusParams, showCampus);
  const campusId = showCampus ? campus.campusId : undefined;
  const duplicateCampus = showCampus && (Array.isArray(requestedCampus) || Array.isArray(campusContext));
  const changeCampus = (id: string) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(campus.selectCampus(id))) if (value) params.set(key, value);
    onNavigate(`/${view}${params.size ? `?${params}` : ''}`);
  };
  const queryParams = new URLSearchParams(campusId ? { campus_id: campusId } : {});
  const query = useApi<unknown>(user && schoolId && !duplicateCampus ? `/api/v1/workspace${queryParams.size ? `?${queryParams}` : ''}` : null, { workspaceAgenda: view === 'today' });
  const resolved = useMemo(() => {
    if (!query.data) return { manifest: null, error: null };
    try {
      const manifest = normalizeWorkspaceManifest(query.data);
      if (!user?.id || !schoolId || !environment) throw new Error('Confirm your account and campus before opening this workspace.');
      assertWorkspaceManifestContext(manifest, { actorUserId: user.id, institutionId: schoolId, environment });
      if (view === 'today' && manifest.today.agenda_included === false) throw new Error('The campus agenda could not be confirmed.');
      if (campusId && (manifest.context.campus_id !== campusId || !manifest.context.campuses?.some(campus => campus.id === campusId))) {
        throw new Error('The selected campus could not be confirmed.');
      }
      return { manifest, error: null };
    } catch (error) {
      return { manifest: null, error: error instanceof Error ? error.message : 'The workspace response could not be verified.' };
    }
  }, [environment, query.data, schoolId, user?.id, campusId, view]);
  const refresh = () => { void query.refetch(); };
  const page = (children: ReactNode) => <Page title={titles[view]} header={view==='today'?null:undefined} refreshing={query.isRefetching} onRefresh={refresh}>{children}</Page>;

  if (!user || !schoolId) return page(<><Empty title="Choose a campus" message="Your workspace opens after you select a campus." />
    {user ? <Button title="Choose a campus" onPress={() => onNavigate(campusSelectionHref(`/${view}`))} /> : null}</>);
  if (environment?.mode === 'simulation' && environment.unavailable) return page(<Empty title="Simulation is unavailable" message="Your selected world could not be confirmed. Open Simulation to recover it or return to Live." onRetry={refresh} />);
  const allCampuses = campusId || duplicateCampus ? <Button title="Show all campuses" kind="secondary" onPress={() => changeCampus('')} /> : null;
  if (duplicateCampus) return page(<><Empty title="Choose one campus" />{allCampuses}</>);
  if (query.isPending) return page(<Loading />);
  if (!canRetainScopedRead(resolved.manifest, query.error) || resolved.error || !resolved.manifest) return page(<><Empty title="Your workspace could not be opened" message={resolved.error ?? (query.error instanceof Error ? query.error.message : 'Refresh to confirm your current workspace.')} onRetry={refresh} />{allCampuses}</>);
  const manifest = betaWorkspace(resolved.manifest);
  const scopeControls = <>
    {showCampus ? <CampusFilter campuses={manifest.context.campuses} value={campusId ?? ''} onChange={changeCampus} /> : null}
    {view==='work'&&campusId ? <Text style={{ color: colors.muted, fontSize: 14 }}>Work without a confirmed campus is also shown.</Text> : null}
    {query.isError ? <Notice tone="warning" message="The latest update could not load. Showing your last confirmed campus view." /> : null}
  </>;
  const content = (todayMapControl?: ReactNode) => <>
    {view==='today'?null:scopeControls}
    <WorkspaceBody followsSharedCampus={campus.followsShared} retained={query.isError} key={`${scopeKey}:${view}`} view={view} manifest={manifest} onNavigate={onNavigate} selectedWorkId={selectedWorkId} todayMapControl={todayMapControl} todayScopeControls={view==='today'?scopeControls:null} />
  </>;
  return view === 'today' ? <TodayWorkspacePage key={scopeKey} manifest={manifest} retained={query.isError} refreshing={query.isRefetching} onRefresh={refresh} onNavigate={onNavigate}>{content}</TodayWorkspacePage>
    : <Page title={titles[view]} refreshing={query.isRefetching} onRefresh={refresh}>{content()}</Page>;
}

/** The real scroll range begins with a tucked-away, published campus. Pulling
 * the feed toward yourself reveals it naturally, and scrolling back into Today
 * hides it again. The explicit button provides the same action without gestures. */
function TodayWorkspacePage({ manifest, retained, refreshing, onRefresh, onNavigate, children }: {
  manifest: WorkspaceManifest; retained: boolean; refreshing: boolean; onRefresh(): void; onNavigate: Navigate; children(mapControl?: ReactNode): ReactNode;
}) {
  const { schoolId, environment } = useSession();
  const { width } = useWindowDimensions();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [visibleKey, setVisibleKey] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const root = schoolId && !retained && todayCampusAllowed(manifest) && environment.mode === 'live' && !environment.unavailable ? `/api/v1/schools/${encodeURIComponent(schoolId)}/campus-scenes` : null;
  const directory = useApi<CampusSceneDirectory>(root ? `${root}/` : null);
  const candidate = !directory.isError && root ? todayPublishedCampus(directory.data, manifest.context.campus_id) : undefined;
  const legacyPublication = useApi<CampusScenePublished>(root && candidate && candidate.has_published_scene === undefined ? `${root}/${encodeURIComponent(candidate.id)}/published/` : null, { refetchInterval: 60_000 });
  const confirmedLegacy = candidate && !legacyPublication.isError && nativeCampusPublicationMatches(legacyPublication.data, candidate.id) && legacyPublication.data?.scene ? legacyPublication.data : undefined;
  const campus = candidate && (candidate.has_published_scene === true || confirmedLegacy) ? candidate : undefined;
  const height = campus ? (width >= 900 ? 240 : 210) : 0;
  const revealKey = campus?.id ?? '';
  const visible = !!campus && visibleKey === revealKey;
  const toggle = (show: boolean) => scroll.current?.scrollTo({ y: show ? 0 : height, animated: true });
  const refresh = () => { onRefresh(); if (root) void directory.refetch(); if (confirmedLegacy) void legacyPublication.refetch(); if (visible) setRefreshVersion(value => value + 1); };
  return <Page title="Today" scrollRef={scroll} refreshing={refreshing} onRefresh={refresh}
    header={null}
    scrollReveal={{ key: revealKey, height, onVisibilityChange: shown => setVisibleKey(shown ? revealKey : null), content: visible && campus ? <TodayCampusOverview key={campus.id} campus={campus} publication={confirmedLegacy} refreshVersion={refreshVersion} onCollapse={() => toggle(false)} onNavigate={onNavigate} /> : null }}>
    {children(campus&&!visible ? <TodayCampusTrigger visible={false} onPress={() => toggle(true)} /> : null)}
  </Page>;
}

function WorkspaceBody({ view, manifest, onNavigate: navigate, selectedWorkId, retained, followsSharedCampus, todayMapControl, todayScopeControls }: WorkspaceScreenProps & { manifest: WorkspaceManifest; retained: boolean; followsSharedCampus: boolean; todayMapControl?: ReactNode; todayScopeControls?: ReactNode }) {
  const { colors } = useTheme();
  const onNavigate = (href: string) => navigate(attendanceWorkDestination(manifest, href));
  const [wideContext, setWideContext] = useState(false);
  const timeZone = manifest.context.operating_time_zone ?? manifest.context.time_zone ?? undefined;
  const { locale } = useInstitutionCalendarPreferences(view === 'today' ? manifest.context.institution_id : null, manifest.context.campus_id ?? undefined);
  const dateSource = manifest.context.local_date ?? manifest.generated_at;
  const date = workspaceDateLabel(dateSource, { timeZone, weekday: true, locale });
  const todayLabel = locale && date !== dateSource ? date : manifest.context.date_label ?? (date !== dateSource ? date : 'Campus day');
  const asOf = locale ? workspaceClockLabel(manifest.generated_at, timeZone, locale) ?? manifest.freshness.as_of : manifest.freshness.as_of;
  const freshness = manifest.freshness.state === 'unknown' ? 'Freshness is not available'
    : `${manifest.freshness.state === 'current' && !retained ? 'Current as of' : manifest.freshness.state === 'refreshing' ? 'Updating from' : 'Last confirmed'} ${asOf}`;
  return <View onLayout={event => setWideContext(event.nativeEvent.layout.width >= 768)} style={[styles.workspace, { gap: view === 'today' ? wideContext ? 32 : 28 : view === 'work' ? 24 : 32 }]}>
    {view === 'today' ? <View style={styles.contextBar}>
      <Text style={[styles.dateLabel, styles.contextScope, { color: colors.ink }]}>{todayLabel}</Text>
      <View style={styles.freshnessRow} accessibilityLabel={freshness}><ClockIcon size={13} color={colors.muted} /><Text style={[styles.freshness, { color: colors.muted }]}>{manifest.freshness.state==='current'&&!retained?asOf:freshness}</Text></View>
      {todayMapControl}
    </View> : null}
    {view==='today'?todayScopeControls:null}
    {manifest.context.scope_label ? <Text style={[styles.context, { color: colors.muted }]}>{manifest.context.scope_label}</Text> : null}
    {view === 'today' ? <Today locale={locale} manifest={manifest} onNavigate={onNavigate} followsSharedCampus={followsSharedCampus} /> : null}
    {view === 'work' ? <Work manifest={manifest} onNavigate={onNavigate} selectedWorkId={selectedWorkId} /> : null}
    {view === 'areas' ? <Areas manifest={manifest} onNavigate={onNavigate} /> : null}
    {view === 'more' ? <More manifest={manifest} onNavigate={onNavigate} /> : null}
  </View>;
}

/** Workspace rhythm follows its web view without changing other native domains. */
function WorkspaceSection({ title, action, count, directory = false, compact = false, children }: { title: string; action?: { title: string; onPress: () => void }; count?: string; directory?: boolean; compact?: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={styles.section}><View style={[styles.sectionHeader, !directory && !compact && styles.todaySectionHeader]}><Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: colors.ink }]}>{title}</Text>{count ? <Text accessibilityLiveRegion="polite" style={[styles.sectionCount, directory && styles.directoryTotal, { color: colors.muted }]}>{count}</Text> : null}{action ? <LinkButton title={action.title} onPress={action.onPress} /> : null}</View>{children}</View>;
}

function entryTiming(entry: WorkspaceEntry, workspaceZone: string, locale?: string | null) {
  if (!entry.starts_at) return null;
  const timeZone = entry.time_zone ?? workspaceZone;
  const start = workspaceClockLabel(entry.starts_at, timeZone, locale);
  if (!start) return null;
  const date = workspaceDateLabel(entry.starts_at, { timeZone, locale });
  const end = entry.ends_at ? workspaceClockLabel(entry.ends_at, timeZone, locale) : null;
  const endDate = end && entry.ends_at ? workspaceDateLabel(entry.ends_at, { timeZone, locale }) : date;
  const startPeriod = /\s([AP]M)$/i.exec(start);
  const endPeriod = end ? /\s([AP]M)$/i.exec(end) : null;
  const startsAt = date === endDate && startPeriod && endPeriod && startPeriod[1]?.toUpperCase() === endPeriod[1]?.toUpperCase() ? start.slice(0, startPeriod.index) : start;
  const label = `${startsAt}${end ? `–${end}` : ''}${endDate !== date ? ` · ends ${endDate}` : ''}${timeZone !== workspaceZone ? ` · ${timeZone.replaceAll('_', ' ')}` : ''}`;
  return { date, time: label, label: `${date} · ${label}` };
}

function Entry({ entry, timeZone, locale, onNavigate, separator = false }: { entry: WorkspaceEntry; timeZone: string; locale?: string | null; onNavigate: Navigate; separator?: boolean }) {
  const { colors } = useTheme(), timing = entryTiming(entry, timeZone, locale);
  const status = entry.status_label && !['Now', 'Next'].includes(entry.status_label) ? entry.status_label : undefined;
  const content = <>
    {timing ? <Text style={[styles.agendaDate, { color: colors.muted, borderColor: colors.border }]}>{timing.date}</Text> : null}
    <View style={styles.entryBody}>
      {timing?.time || entry.time_label ? <Text style={[styles.agendaTime, { color: colors.muted }]}>{timing?.time ?? entry.time_label}</Text> : null}
      <Text style={[styles.rowTitle, { color: colors.ink }]}>{entry.title}</Text>
      {entry.detail ? <Text style={[styles.body, { color: colors.muted }]}>{entry.detail}</Text> : null}
      {status ? <Text style={[styles.body, { color: entry.tone === 'critical' ? colors.danger : entry.tone === 'attention' ? colors.warning : colors.muted }]}>{status}</Text> : null}
    </View>
    {entry.href ? <Icon name="arrow" size={18} muted /> : null}
  </>;
  const rowStyle = [styles.agendaEntry, { borderTopWidth: separator ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }];
  return entry.href ? <Pressable accessibilityRole="button" accessibilityLabel={[entry.title, timing?.label ?? entry.time_label, entry.detail, status, entry.action_label].filter(Boolean).join(', ')} onPress={() => onNavigate(entry.href!)} style={({ pressed }) => [...rowStyle, { opacity: pressed ? 0.7 : 1 }]}>{content}</Pressable> : <View style={rowStyle}>{content}</View>;
}

function AgendaRows({ entries, timeZone, locale, onNavigate, initialLimit = 4 }: { entries: readonly WorkspaceEntry[]; timeZone: string; locale?: string | null; onNavigate: Navigate; initialLimit?: number }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? entries : entries.slice(0, initialLimit);
  return <>
    <View style={[styles.agendaSurface, { backgroundColor: colors.row }]}>{visible.map((entry, index) => {
      const timing = entryTiming(entry, timeZone, locale);
      const time = timing?.time ?? entry.time_label ?? (entry.local_date ? 'All day' : null);
      const status = entry.status_label && !['Now', 'Next'].includes(entry.status_label) ? entry.status_label : undefined;
      const body = <><View style={styles.agendaIcon}><Icon name={iconForDestination(entry.href ?? '', 'calendar')} destination={entry.href ?? undefined} size={24} /></View>
        <View style={styles.entryBody}>{time ? <Text style={[styles.agendaTime, { color: colors.muted }]}>{time}</Text> : null}<Text style={[styles.rowTitle, { color: colors.ink }]}>{entry.title}</Text>
        {entry.detail ? <Text style={[styles.body, { color: colors.muted }]}>{entry.detail}</Text> : null}
        {status ? <Text style={[styles.source, { color: entry.tone === 'critical' ? colors.danger : entry.tone === 'attention' ? colors.warning : colors.muted }]}>{status}</Text> : null}</View>
        {entry.href ? <Icon name="chevron" size={16} muted /> : null}</>;
      const rowStyle = [styles.agendaCompactRow, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }];
      return entry.href ? <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={[entry.title, time, entry.detail, status, entry.action_label].filter(Boolean).join(', ')} onPress={() => onNavigate(entry.href!)} style={({ pressed }) => [...rowStyle, { opacity: pressed ? .7 : 1 }]}>{body}</Pressable> : <View key={entry.id} style={rowStyle}>{body}</View>;
    })}</View>
    {entries.length > initialLimit ? <LinkButton title={expanded ? 'Show less' : `Show all ${entries.length}`} expanded={expanded} onPress={() => setExpanded(!expanded)} /> : null}
  </>;
}

function TodayPriorityRows({ items, onNavigate }: { items: readonly WorkspaceWorkItem[]; onNavigate: Navigate }) {
  const { colors } = useTheme();
  return <View style={[styles.agendaSurface, { backgroundColor: colors.row }]}>{items.map((item, index) => {
    const urgency = item.urgency === 'critical' || item.urgency === 'overdue' ? colors.danger : item.urgency === 'due_soon' ? colors.warning : colors.muted;
    const detail = [...new Set([item.status_label, item.due_label])].filter(Boolean).join(' · ');
    return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={[item.title, detail, item.action_label].filter(Boolean).join(', ')} onPress={() => onNavigate(item.href)} style={({ pressed }) => [styles.agendaCompactRow, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, opacity: pressed ? .7 : 1 }]}>
      <View style={styles.agendaIcon}><Icon name={iconForDestination(item.href, 'work')} destination={item.href} size={24} /></View><View style={styles.entryBody}><Text style={[styles.rowTitle, { color: colors.ink }]}>{item.title}</Text>{detail ? <Text style={[styles.source, { color: urgency }]}>{detail}</Text> : null}</View><Icon name="chevron" size={16} muted />
    </Pressable>;
  })}</View>;
}

function Today({ manifest, onNavigate, followsSharedCampus, locale }: { manifest: WorkspaceManifest; locale?: string | null; onNavigate: Navigate; followsSharedCampus: boolean }) {
  const { colors } = useTheme();
  const [showFuture, setShowFuture] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { today } = manifest;
  const campus = manifest.context.campus_id;
  const workHref = campus ? `/work?${new URLSearchParams({ campus_id: campus, ...(followsSharedCampus ? { campus_context: 'shared' } : {}) })}` : '/work';
  const priorities = dailyPriorityWork(manifest);
  const currentInstant = Date.parse(manifest.generated_at);
  const ongoing = today.now.filter(entry => entry.starts_at && entry.ends_at
    && Date.parse(entry.starts_at) <= currentInstant && currentInstant < Date.parse(entry.ends_at));
  const current = ongoing[0];
  const ongoingIds = new Set(ongoing.map(entry => entry.id));
  const campusUpdates = today.now.filter(entry => !ongoingIds.has(entry.id));
  const calendar = manifest.areas.find(area => area.key === 'calendar');
  const timetable = manifest.areas.find(area => area.key === 'timetable');
  const timezone = manifest.context.operating_time_zone ?? manifest.context.time_zone ?? 'UTC';
  const agenda = workspaceDayAgenda(manifest);
  const totalWork = manifest.work.counts?.needs_me ?? manifest.work.items.filter(item => item.direction !== 'waiting').length;
  const currentTime = current ? entryTiming(current, timezone, locale)?.time ?? current.time_label : null;
  const hasContent = today.now.length || agenda.today.length || agenda.future.length || priorities.length || totalWork;
  const calendarAction = calendar ? { title: 'Calendar', onPress: () => onNavigate(calendar.href) } : undefined;
  const critical = priorities.some(item => item.urgency === 'critical' || item.urgency === 'overdue');
  const prioritySection = priorities.length ? <WorkspaceSection title="Needs attention" action={{ title: 'All work', onPress: () => onNavigate(workHref) }}>
    <TodayPriorityRows items={priorities.slice(0, 3)} onNavigate={onNavigate} />
    {priorities.length > 3 ? <LinkButton title={`${priorities.length - 3} more priorities`} onPress={() => onNavigate(workHref)} /> : null}
  </WorkspaceSection> : null;
  const dailySchedule = agenda.today.length ? <WorkspaceSection title="Today's schedule" action={calendarAction}>
    <AgendaRows key={agenda.date} entries={agenda.today} timeZone={timezone} locale={locale} onNavigate={onNavigate} />
  </WorkspaceSection> : null;
  return <>
    {manifest.work.coverage === 'partial' || today.limitations?.length ? <Notice tone="warning" message="Some campus updates could not be confirmed. Check the owning areas or refresh." /> : null}
    {current ? <WorkspaceSection title="Happening now">
      <View style={[styles.current, { backgroundColor: colors.row, borderColor: colors.border }]}>
        <View style={styles.currentContext}><View style={[styles.currentBadge, { backgroundColor: colors.logoGreenSoft }]}><Icon name={iconForDestination(current.href ?? '', 'today')} destination={current.href ?? undefined} size={26} /></View>{currentTime ? <Text style={[styles.currentTime, { color: colors.muted }]}>{currentTime}</Text> : null}</View>
        <Text accessibilityRole="header" style={[styles.currentTitle, { color: colors.ink }]}>{current.title}</Text>
        {current.detail ? <Text style={[styles.body, { color: colors.muted }]}>{current.detail}</Text> : null}
        {current.href ? <Pressable accessibilityRole="button" onPress={() => onNavigate(current.href!)} style={({ pressed }) => [styles.primaryAction, { backgroundColor: colors.action, opacity: pressed ? .75 : 1 }]}><Text style={[styles.primaryActionText, { color: colors.onAction }]}>{current.action_label ?? 'View activity'}</Text><Icon name="arrow" size={18} color={colors.onAction} /></Pressable> : null}
        {current.source_label ? <View style={styles.currentEvidence}><Pressable accessibilityRole="button" accessibilityState={{ expanded: sourceOpen }} onPress={() => setSourceOpen(!sourceOpen)} style={styles.sourceToggle}><InfoIcon size={16} color={colors.muted} /><Text style={[styles.source, styles.sourceToggleLabel, { color: colors.muted }]}>Activity details</Text></Pressable>{sourceOpen ? <Text style={[styles.source, { color: colors.muted }]}>{current.source_label}</Text> : null}</View> : null}
      </View>
      {ongoing.length > 1 ? <AgendaRows entries={ongoing.slice(1)} initialLimit={3} timeZone={timezone} locale={locale} onNavigate={onNavigate} /> : null}
    </WorkspaceSection> : null}
    {critical ? prioritySection : null}
    {dailySchedule}
    {campusUpdates.length ? <WorkspaceSection title="Campus at a glance"><AgendaRows entries={campusUpdates} timeZone={timezone} locale={locale} onNavigate={onNavigate} /></WorkspaceSection> : null}
    {!critical ? prioritySection : null}
    {!today.now.length && !agenda.today.length && !priorities.length && !agenda.future.length && manifest.work.coverage !== 'partial' ? <Empty title="Your day has room" message="Connected campus activities and daily priorities appear here." /> : null}
    {totalWork > priorities.length ? <View style={styles.trailingLink}><LinkButton title={`${totalWork - priorities.length} other ${totalWork - priorities.length === 1 ? 'item' : 'items'} in Work`} onPress={() => onNavigate(workHref)} /></View> : null}
    {agenda.future.length ? <WorkspaceSection title="Coming up" action={calendarAction}>
      {(showFuture ? agenda.future : agenda.future.slice(0, 2)).map(({ day, entries }) => <View key={day} style={styles.agendaDay}>
        <Text accessibilityRole="header" style={[styles.agendaDayLabel, { color: colors.ink }]}>{workspaceDateLabel(day, { timeZone: timezone, locale, weekday: true })}</Text>
        <AgendaRows entries={entries} initialLimit={3} timeZone={timezone} locale={locale} onNavigate={onNavigate} />
      </View>)}
      {agenda.future.length > 2 ? <LinkButton title={showFuture ? 'Show fewer days' : `More days · ${agenda.future.length - 2}`} expanded={showFuture} onPress={() => setShowFuture(!showFuture)} /> : null}
    </WorkspaceSection> : null}
    {!hasContent && timetable ? <LinkButton title="Open timetable" onPress={() => onNavigate(timetable.href)} /> : null}
  </>;
}


function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { value: T; label: string; count: number }[]; value: T; onChange: (value: T) => void }) {
  const { colors } = useTheme();
  return <View style={[styles.segments, { backgroundColor: colors.row }]} accessibilityLabel={label}>
    {options.map(option => <Pressable key={option.value} accessibilityRole="button" accessibilityLabel={`${option.label}, ${countLabel(option.count, 'item')}`} accessibilityState={{ selected: value === option.value }} onPress={() => onChange(option.value)} style={({ pressed }) => [styles.choice, styles.segment, { backgroundColor: value === option.value ? colors.surface : 'transparent', opacity: pressed ? 0.75 : 1 }]}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} style={[styles.choiceText, { color: value === option.value ? colors.link : colors.muted }]}>{option.label}</Text>
      <Text style={[styles.segmentCount, { backgroundColor: colors.surfaceSoft, color: colors.muted }]}>{option.count}</Text>
    </Pressable>)}
  </View>;
}

function WorkRow({ item, onNavigate, timeZone, separator = false }: { item: WorkspaceWorkItem; onNavigate: Navigate; timeZone: string; separator?: boolean }) {
  const { colors } = useTheme();
  const unread = useNotificationTrail().count([item.href]);
  const [wide, setWide] = useState(false);
  const kind = item.kind === 'request' ? 'Request' : item.kind === 'offer' ? 'Offer' : 'Task';
  const due = item.due_label ?? (item.due_at ? `Due ${workspaceDateLabel(item.due_at, { timeZone, time: true })}` : null);
  const metadata = [...new Set([item.status_label, due].filter(Boolean))];
  const owner = item.direction === 'waiting' && item.owner ? `With ${item.owner.label}` : null;
  const subject = item.subject_label && item.subject_label !== item.title && item.subject_label !== item.detail ? item.subject_label : null;
  const tone = item.urgency === 'overdue' || item.urgency === 'critical' ? colors.danger : item.urgency === 'due_soon' ? colors.warning : colors.muted;
  const action = <View style={styles.workAction}><Text style={[styles.actionText, { color: colors.link }]}>{item.action_label}</Text><Icon name="arrow" size={16} /></View>;
  return <Pressable onLayout={event => setWide(event.nativeEvent.layout.width > 600)} accessibilityRole="button" accessibilityLabel={[kind, ...metadata, item.title, subject, item.detail, owner, item.source_label, item.action_label, unread ? 'New update' : null].filter(Boolean).join(', ')} onPress={() => onNavigate(item.href)} style={({ pressed }) => [styles.workRow, { borderTopWidth: separator ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, opacity: pressed ? 0.7 : 1 }]}>
    <View style={[styles.workIcon, wide && styles.workIconWide]}><Icon name={iconForDestination(item.href, item.kind === 'request' ? 'request' : item.kind === 'offer' ? 'offer' : 'task')} destination={item.href} size={28} /></View>
    <View style={styles.workBody}>
      <Text style={[styles.rowTitle, { color: colors.ink }]}>{item.title}</Text>
      <View style={styles.workMetadata}>{metadata.map(label => <Text key={label} style={[styles.metadata, { color: tone }]}>{label}</Text>)}</View>
      {subject ? <Text style={[styles.source, { color: colors.ink }]}>{subject}</Text> : null}
      {item.detail ? <Text style={[styles.body, { color: colors.muted }]}>{item.detail}</Text> : null}
      {owner ? <Text style={[styles.body, { color: colors.muted }]}>{owner}</Text> : null}
      {item.source_label ? <Text style={[styles.source, { color: colors.muted }]}>{workCategoryLabel(item)}</Text> : null}
      {!wide ? action : null}
    </View>
    <AttentionDot count={unread} />{wide ? <View style={styles.workDesktopAction}>{action}</View> : null}
  </Pressable>;
}

function calendarDay(date: Date, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value ?? '').join('-');
}

/** The picker carries a civil date in UTC; record instants use the campus zone. */
function WorkDatePicker({ label, value, initialDay, open, onClose, onChange }: { label: string; value: string; initialDay: string; open: boolean; onClose: () => void; onChange: (value: string) => void }) {
  const { colors, dark } = useTheme();
  const [draft, setDraft] = useState(initialDay);
  useEffect(() => { if (open) setDraft(value || initialDay); }, [initialDay, open, value]);
  if (Platform.OS === 'web') return open ? <View style={{ gap: 8 }}><Text style={{ color: colors.muted, fontSize: 14 }}>{label}</Text>{createElement('input', { type: 'date', value: draft, 'aria-label': label, onChange: (event: { target: { value: string } }) => { const day = event.target.value; if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day + 'T12:00:00Z')) && new Date(day + 'T12:00:00Z').toISOString().slice(0, 10) === day) setDraft(day); }, style: { minHeight: 44, fontSize: 16, padding: 8, border: `1px solid ${colors.border}`, borderRadius: 16, backgroundColor: colors.surface, color: colors.ink, colorScheme: dark ? 'dark' : 'light' } })}<View style={{ flexDirection: 'row', gap: 8 }}><ControlButton title="Cancel" onPress={onClose} /><ControlButton title="Apply date" kind="primary" onPress={() => { onChange(draft); onClose(); }} /></View></View> : null;
  const date = new Date(`${draft}T12:00:00Z`);
  const picker = <DateTimePicker accessibilityLabel={label} value={date} mode="date" timeZoneName="UTC" display={Platform.OS === 'ios' ? 'inline' : 'default'} themeVariant={dark ? 'dark' : 'light'} accentColor={colors.link} onValueChange={(_event, next) => { const day = next.toISOString().slice(0, 10); setDraft(day); if (Platform.OS !== 'ios') { onChange(day); onClose(); } }} onDismiss={onClose} />;
  if (Platform.OS !== 'ios') return open ? picker : null;
  return <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}><SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}><ScrollView contentContainerStyle={styles.dateSheet} keyboardShouldPersistTaps="handled"><View style={styles.dateSheetHeader}><Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: colors.ink }]}>{label}</Text><ControlButton title="Cancel" onPress={onClose} /></View>{picker}<ControlButton title="Apply date" kind="primary" onPress={() => { onChange(draft); onClose(); }} /></ScrollView></SafeAreaView></SafeAreaProvider></Modal>;
}

function Work({ manifest, onNavigate, selectedWorkId }: { manifest: WorkspaceManifest; onNavigate: Navigate; selectedWorkId?: string | null }) {
  const { colors } = useTheme();
  const scrollToTop = usePageScroll();
  const [direction, setDirection] = useState<'needs_me' | 'waiting' | 'completed'>('needs_me');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [urgency, setUrgency] = useState('all');
  const [date, setDate] = useState('');
  const [dateMode, setDateMode] = useState<'due' | 'added'>('due');
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const timeZone = manifest.context.operating_time_zone ?? manifest.context.time_zone ?? 'UTC';
  const dayFormatter = useMemo(() => { try { return new Intl.DateTimeFormat('en-CA', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }); } catch { return null; } }, [timeZone]);
  const sourceNow = new Date(manifest.generated_at);
  const initialDay = manifest.context.local_date ?? (dayFormatter && Number.isFinite(sourceNow.getTime()) ? calendarDay(sourceNow, dayFormatter) : '');
  const needsMe = manifest.work.items.filter(item => item.direction !== 'waiting');
  const waiting = manifest.work.items.filter(item => item.direction === 'waiting');
  const completed = manifest.work.completed ?? manifest.today.completed_automatically ?? [];
  const selected: readonly (WorkspaceWorkItem | WorkspaceEntry)[] = direction === 'completed' ? completed : direction === 'waiting' ? waiting : needsMe;
  const isWork = (entry: WorkspaceWorkItem | WorkspaceEntry): entry is WorkspaceWorkItem => 'kind' in entry;
  const query = search.trim().toLocaleLowerCase();
  const categories = [...new Set(selected.map(workCategoryLabel))].sort((a,b) => a.localeCompare(b));
  const activeCategory = categories.includes(category) ? category : 'all';
  const dateLabel = direction === 'completed' ? 'Completed on' : dateMode === 'due' ? 'Due on' : 'Added on';
  const filtered = selected.filter(item => {
    const workItem = isWork(item) ? item : null;
    const dateValue = workItem ? (dateMode === 'due' ? workItem.due_at : workItem.created_at) : item.starts_at ?? item.local_date;
    const itemDay = dateValue && /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : dayFormatter && dateValue && Number.isFinite(Date.parse(dateValue)) ? calendarDay(new Date(dateValue), dayFormatter) : null;
    return (activeCategory === 'all' || workCategoryLabel(item) === activeCategory)
      && (direction === 'completed' || urgency === 'all' || workItem?.urgency === urgency)
      && (!date || itemDay === date)
      && `${item.title} ${item.detail ?? ''} ${workItem?.subject_label ?? ''} ${item.status_label ?? ''} ${workItem?.owner?.label ?? ''} ${item.source_label ?? ''}`.toLocaleLowerCase().includes(query);
  });
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const activePage = Math.min(page, pages);
  const items = filtered.slice((activePage - 1) * 10, activePage * 10);
  const partial = manifest.work.coverage === 'partial';
  const recovery = workspaceWorkRecovery(manifest.work.items, selectedWorkId, manifest.areas);
  useEffect(() => { if (selectedWorkId) scrollToTop(); }, [scrollToTop, selectedWorkId]);
  const hasFilters = Boolean(query || date || activeCategory !== 'all' || direction !== 'completed' && urgency !== 'all');
  const clearFilters = () => { setSearch(''); setDate(''); setCategory('all'); setUrgency('all'); setPage(1); };
  const changePage = (next: number) => { setPage(next); scrollToTop(); };
  const changeDirection = (value: typeof direction) => { setDirection(value); setCategory('all'); setUrgency('all'); setDate(''); setPage(1); };
  const resultLabel = pages > 1 ? `${(activePage - 1) * 10 + 1}–${(activePage - 1) * 10 + items.length} of ${filtered.length}` : `${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}`;
  return <>
    <View style={styles.workControls}>
      <Choice label="Work views" value={direction} options={[{ value: 'needs_me', label: 'Needs me', count: manifest.work.counts?.needs_me ?? needsMe.length }, { value: 'waiting', label: 'Waiting', count: manifest.work.counts?.waiting ?? waiting.length }, { value: 'completed', label: 'Completed', count: completed.length }]} onChange={changeDirection} />
      {selected.length || hasFilters ? <View style={styles.tools}>
        <View style={styles.search}><SearchField variant="outlined" label="Search work" value={search} onChangeText={(value: string) => { setSearch(value.slice(0, 120)); setPage(1); }} placeholder="Find work" /></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Work filters" accessibilityState={{ expanded: filtersOpen }} onPress={() => setFiltersOpen(!filtersOpen)} style={({ pressed }) => [styles.dateButton, { borderColor: colors.border, backgroundColor: hasFilters ? colors.positiveSoft : colors.surface, opacity: pressed ? .7 : 1 }]}><Icon name="settings" size={18} /><Text style={[styles.dateButtonText, { color: hasFilters ? colors.link : colors.muted }]}>Filters</Text></Pressable>
      </View> : null}
      {filtersOpen ? <View style={[styles.filterPanel, { backgroundColor: colors.row }]}>
        <ChoiceMenu label="Area" value={activeCategory} options={[{ value: 'all', label: 'All areas' }, ...categories.map(label => ({ value: label, label }))]} onChange={value => { setCategory(value); setPage(1); }} showLabel wrapSelectedLabel />
        {direction !== 'completed' ? <ChoiceMenu label="Priority" value={urgency} options={[{ value: 'all', label: 'All priorities' }, { value: 'critical', label: 'Urgent' }, { value: 'overdue', label: 'Overdue' }, { value: 'due_soon', label: 'Due soon' }, { value: 'normal', label: 'Routine' }]} onChange={value => { setUrgency(value); setPage(1); }} showLabel wrapSelectedLabel /> : null}
        <View style={styles.dateFilter}>{direction !== 'completed' ? <ChoiceMenu label="Date type" value={dateMode} options={[{ value: 'due', label: 'Due on' }, { value: 'added', label: 'Added on' }]} onChange={value => { setDateMode(value as 'due' | 'added'); setDate(''); setPage(1); }} /> : <Text style={[styles.source, { color: colors.muted }]}>Completed on</Text>}
          {initialDay ? <ControlButton title={date || 'Choose date'} onPress={() => setPickerOpen(true)} /> : null}{date ? <ControlButton title="Clear date" onPress={() => { setDate(''); setPage(1); }} /> : null}
        </View>
        {hasFilters ? <LinkButton title="Clear filters" onPress={clearFilters} /> : null}
      </View> : null}
    </View>
    {initialDay ? <WorkDatePicker label={dateLabel} value={date} initialDay={initialDay} open={pickerOpen} onClose={() => setPickerOpen(false)} onChange={value => { setDate(value); setPage(1); }} /> : null}
    {partial ? <Notice tone="warning" message="Some work could not be included. Check the owning areas while this queue is incomplete." /> : null}
    {recovery ? <View role="status" accessibilityLabel="Work item recovery" accessibilityLiveRegion="polite" style={styles.recovery}>
      <Text accessibilityRole="header" style={[styles.recoveryTitle, { color: colors.ink }]}>{recovery.title}</Text>
      <Text style={[styles.body, { color: colors.muted }]}>{recovery.explanation}</Text>
      {recovery.status ? <Text style={[styles.body, { color: colors.muted }]}>{recovery.status}</Text> : null}
      {recovery.area ? <ControlButton title={`Open ${recovery.area.label}`} onPress={() => onNavigate(recovery.area!.href)} /> : null}
      <ScreenBack title="Back to Work" fallbackHref="/work" />
    </View> : null}
    {items.length ? <WorkspaceSection compact title={direction === 'waiting' ? 'Waiting on others' : direction === 'completed' ? 'Recently completed' : 'Open work'} count={`${resultLabel}${partial && direction !== 'completed' ? ' available' : ''}`}>
      <ListGroup>{items.map((item, index) => isWork(item) ? <WorkRow key={item.id} item={item} timeZone={timeZone} separator={index > 0} onNavigate={onNavigate} /> : <View key={item.id} style={styles.completedRow}><Entry entry={item} timeZone={timeZone} separator={index > 0} onNavigate={onNavigate} /></View>)}</ListGroup>
    </WorkspaceSection> : <Empty title={hasFilters ? 'No matching work' : direction === 'completed' ? 'No recent completions' : partial ? 'No work could be shown' : direction === 'waiting' ? 'No tracked requests are waiting' : 'Nothing needs you right now'} message={hasFilters ? 'Try changing the filters.' : partial && direction !== 'completed' ? 'Check the owning areas while part of this queue is unavailable.' : direction === 'waiting' ? 'Submitted work appears here while someone else needs to respond.' : direction === 'completed' ? 'Confirmed recent outcomes appear here.' : 'You can follow requests in Waiting.'} />}
    {hasFilters && !filtersOpen ? <LinkButton title="Clear filters" onPress={clearFilters} /> : null}
    {pages > 1 ? <View style={styles.pagination}>
      <LinkButton title="Previous" disabled={activePage === 1} onPress={() => changePage(activePage - 1)} />
      <Text style={[styles.pageNumber, { color: colors.muted }]}>Page {activePage} of {pages}</Text>
      <LinkButton title="Next" disabled={activePage === pages} onPress={() => changePage(activePage + 1)} />
    </View> : null}
  </>;
}

function DirectoryRow({ title, detail, icon, iconDestination, count, separator, onPress, attentionRoutes }: { title: string; detail?: string | null; icon: string; iconDestination?: string; count?: number; separator?: boolean; onPress: () => void; attentionRoutes?: readonly string[] }) {
  const { colors } = useTheme();
  const trail = useNotificationTrail();
  const unread = trail.count(attentionRoutes ?? (iconDestination ? [iconDestination] : []));
  return <Pressable accessibilityRole="button" accessibilityLabel={[`Open ${title}`, detail, count ? `${countLabel(count, 'item')} ${count === 1 ? 'needs' : 'need'} attention` : null, unread ? `${unread} unread updates` : null].filter(Boolean).join(', ')} onPress={onPress} style={({ pressed }) => [styles.directoryRow, { borderTopWidth: separator ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, opacity: pressed ? .7 : 1 }]}><View style={styles.directoryIcon}><Icon name={icon} size={30} destination={iconDestination} /></View><View style={styles.directoryBody}><Text style={[styles.rowTitle, { color: colors.ink }]}>{title}</Text>{detail ? <Text style={[styles.body, { color: colors.muted }]}>{detail}</Text> : null}</View><AttentionDot count={unread} />{count ? <Text style={[styles.attentionCount, { color: colors.warning, backgroundColor: colors.warningSoft }]}>{count}</Text> : null}<Icon name="arrow" size={17} muted /></Pressable>;
}

function Areas({ manifest, onNavigate }: { manifest: WorkspaceManifest; onNavigate: Navigate }) {
  const { environment, memberships, onboarding, publicDemo } = useSession();
  const trail = useNotificationTrail();
  const schoolId = manifest.context.institution_id;
  const hasStartingPoints = environment.mode === 'live' && !environment.unavailable && !publicDemo
    && (onboarding?.selected_goal_count ?? 0) > 0
    && memberships.some(member => member.school_id === schoolId && member.role === 'admin' && member.access_scope === 'campus');
  const setup = useApi<ProgressiveWorkspace>(hasStartingPoints ? '/api/v1/onboarding/workspace/' : null,
    { staleTime: 0, refetchInterval: false });
  const { primary, more } = groupStartingAreas(manifest.areas, hasStartingPoints && !setup.isError ? setup.data : undefined, schoolId);
  const list = (areas: readonly WorkspaceArea[]) => <ListGroup inset>
    {areas.map((area, index) => <DirectoryRow key={area.key} separator={index > 0} title={area.label} detail={area.description} count={area.attention_count} icon={iconForDestination(area.href, area.icon ?? area.key)} iconDestination={area.href} attentionRoutes={[area.href, ...area.surfaces.map(surface => surface.href)]} onPress={() => onNavigate(area.href)} />)}
  </ListGroup>;
  if (!manifest.areas.length) return <Empty title="No areas available" message="Campus areas appear when your access is set up." />;
  return <>
    {primary.length ? list(primary) : null}
    {more.length ? <Disclosure title="More available areas" attentionCount={trail.count(more.flatMap(area => [area.href, ...area.surfaces.map(surface => surface.href)]))}>{list(more)}</Disclosure> : null}
  </>;
}

function More({ manifest, onNavigate }: { manifest: WorkspaceManifest; onNavigate: Navigate }) {
  const [search, setSearch] = useState('');
  const groups = manifest.more.groups?.length ? manifest.more.groups : [
    ...(manifest.more.setup.length ? [{ key: 'setup', label: 'Campus setup', items: manifest.more.setup }] : []),
    ...(manifest.more.other?.length ? [{ key: 'other', label: 'Other tools', items: manifest.more.other }] : []),
  ];
  const query = search.trim().toLocaleLowerCase();
  const searchGroups = query && manifest.areas.length
    ? [...groups, { key: 'area-search', label: 'Areas', items: manifest.areas.flatMap(area => [
      { key: area.key, label: area.label, description: area.description, href: area.href, icon: area.icon },
      ...area.surfaces.filter(surface => surface.href !== area.href && betaDestinationVisible(surface.href)).map(surface => ({
        key: area.key + ':' + surface.key, label: surface.label, description: surface.description, href: surface.href, icon: area.icon,
      })),
    ]) }] : groups;
  const filtered = searchGroups.map(group => ({ ...group, items: group.items.filter(item => `${group.label} ${item.label} ${item.description ?? ''}`.toLocaleLowerCase().includes(query)) })).filter(group => group.items.length);
  return <>
    {(groups.length || manifest.areas.length) ? <SearchField variant="pill" label="Search tools" value={search} onChangeText={setSearch} onClear={() => setSearch('')} placeholder="Search tools" /> : <Empty title="No additional tools" message="Setup and lower-frequency tools will appear here when they are available to you." />}
    {query && !filtered.length ? <Empty title="No matching tools" message="Try another name, or clear the search to see everything available to you." /> : null}
    {filtered.map(group => <WorkspaceSection directory key={group.key} title={group.label}>
      <ListGroup inset>{group.items.map((item, index) => <DirectoryRow key={item.key} separator={index > 0} title={item.label} detail={item.description} icon={iconForDestination(item.href, item.icon ?? item.key)} iconDestination={item.href} onPress={() => onNavigate(item.href)} />)}</ListGroup>
    </WorkspaceSection>)}
  </>;
}

const styles = StyleSheet.create({
  workspace: { paddingTop: 12, paddingBottom: 24 },
  section: { gap: 12 },
  sectionHeader: { minHeight: 28, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  todaySectionHeader: { minHeight: 44 },
  sectionTitle: { flexGrow: 1, flexShrink: 1, fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -.5 },
  sectionCount: { fontSize: 12, lineHeight: 18 },
  directoryTotal: { fontSize: 11, fontWeight: '600' },
  contextBar: { minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 9, rowGap: 4 },
  contextScope: { flexGrow: 1, flexShrink: 1 },
  context: { fontSize: 14, lineHeight: 20 },
  dateLabel: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  freshness: { flexShrink: 1, fontSize: 12, lineHeight: 18 },
  freshnessRow: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  body: { fontSize: 14, lineHeight: 21 },
  rowTitle: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  metadata: { fontSize: 12, lineHeight: 18, fontWeight: '500' },
  source: { fontSize: 12, lineHeight: 18 },
  current: { borderRadius: themeRadii.radiusCard, borderWidth: 1, padding: 20 },
  currentContext: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  currentBadge: { width: 40, height: 40, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  currentTitle: { marginTop: 12, marginBottom: 6, fontSize: 22, lineHeight: 29, fontWeight: '600', letterSpacing: -.55 },
  currentTime: { flex: 1, fontSize: 14, lineHeight: 21 },
  primaryAction: { minHeight: 48, alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, borderRadius: themeRadii.radiusControl, paddingVertical: 12, paddingHorizontal: 16 },
  primaryActionText: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  currentEvidence: { marginTop: 12 },
  sourceToggle: { minHeight: 44, alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 },
  sourceToggleLabel: { flexShrink: 1, textDecorationLine: 'underline' },
  trailingLink: { alignItems: 'flex-end' },
  agendaSurface: { borderRadius: themeRadii.radiusRow, overflow: 'hidden' },
  agendaCompactRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14 },
  agendaIcon: { alignItems: 'center', justifyContent: 'center', width: 28, flexShrink: 0 },
  agendaDay: { gap: 8 },
  agendaDayLabel: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  agendaEntry: { minHeight: 80, flexDirection: 'row', alignItems: 'center', paddingVertical: 16, gap: 12 },
  agendaDate: { width: 76, flexShrink: 0, paddingRight: 12, borderRightWidth: StyleSheet.hairlineWidth, fontSize: 13, lineHeight: 20 },
  agendaTime: { fontSize: 13, lineHeight: 20, fontWeight: '600' },
  entryBody: { flex: 1, minWidth: 0, gap: 4 },
  workRow: { minHeight: 80, flexDirection: 'row', alignItems: 'flex-start', padding: 16, gap: 12 },
  workIcon: { width: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  workIconWide: { width: 36 },
  workBody: { flex: 1, minWidth: 0, gap: 4 },
  workMetadata: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 4 },
  workAction: { minHeight: 24, marginTop: 4, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  workDesktopAction: { maxWidth: '35%', alignSelf: 'center' },
  actionText: { flexShrink: 1, fontSize: 14, lineHeight: 21, fontWeight: '600' },
  segments: { flexDirection: 'row', padding: 4, gap: 4, borderRadius: themeRadii.radiusControl },
  choice: { minHeight: 48, paddingHorizontal: 5, paddingVertical: 8, borderRadius: 12, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center' },
  segment: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0 },
  choiceText: { flexShrink: 1, fontSize: 13, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  segmentCount: { minWidth: 20, flexShrink: 0, paddingVertical: 2, paddingHorizontal: 4, borderRadius: 12, textAlign: 'center', fontSize: 12, lineHeight: 18 },
  workControls: { gap: 12 },
  filterPanel: { gap: 12, padding: 12, borderRadius: themeRadii.radiusControl },
  completedRow: { paddingHorizontal: 12 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, minWidth: 0 },
  dateButton: { minHeight: 48, borderWidth: 1, borderRadius: themeRadii.radiusControl, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  dateButtonText: { fontSize: 14, lineHeight: 21, flexShrink: 1 },
  dateFilter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dateSheet: { flexGrow: 1, padding: 20, gap: 20 },
  dateSheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  directoryRow: { minHeight: 68, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  directoryIcon: { width: 34, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  directoryBody: { flex: 1, minWidth: 0, gap: 3 },
  attentionCount: { minWidth: 24, minHeight: 24, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 12, fontSize: 10, lineHeight: 16, fontWeight: '800', textAlign: 'center' },
  pagination: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pageNumber: { fontSize: 12, lineHeight: 18 },
  recovery: { gap: 12, marginTop: 12 },
  recoveryTitle: { fontSize: 20, lineHeight: 27, fontWeight: '600' },
});
