import type { CampusPolicyAccess } from '../../../packages/contracts/src/wire/features/campusPolicyAccess';
import { useSession } from '../auth/SessionProvider';
import { campusPolicyHref, type CampusPolicyRule } from '../lib/campus-policy-route';
import { useApi } from '../lib/query';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { ScreenBack } from '../ui/BackNavigation';
import { Empty, ListGroup, Loading, Notice, Page, Row } from '../ui/components';
import { CampusAttendanceWindowFields } from './CampusAttendanceWindows';
import { CampusTermWindowFields } from './CampusTermWindows';
import { SetupCommandStatus, useSetupCommand } from './SetupCommand';

const ruleOptions = [
  { id: 'terms', field: 'term_windows', title: 'Campus term windows', detail: 'Dates for new timetables', unavailable: 'No campus term appointment' },
  { id: 'qr', field: 'qr_check_in', title: 'Campus QR check-in', detail: 'When students can check in for a class', unavailable: 'No campus check-in appointment' },
  { id: 'event', field: 'event_attendance_window', title: 'Campus event attendance', detail: 'When staff can enter and close an event register', unavailable: 'No campus event attendance appointment' },
  { id: 'observation', field: 'event_observation_window', title: 'Campus event observations', detail: 'When attendance may have been observed', unavailable: 'No campus event observation appointment' },
  { id: 'deadline', field: 'daily_register_deadline', title: 'Campus daily register deadline', detail: 'When daily class registers appear in Work', unavailable: 'No campus daily register appointment' },
] as const satisfies ReadonlyArray<{ id: CampusPolicyRule; field: keyof CampusPolicyAccess['campuses'][number]; title: string; detail: string; unavailable: string }>;

function canEdit(campus: CampusPolicyAccess['campuses'][number], option: typeof ruleOptions[number]) {
  return campus[option.field] === true;
}

export function CampusPolicyScreen({ href, onNavigate }: { href: string; onNavigate(href: string): void }) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <CampusPolicyWorkspace key={scopeKey} schoolId={schoolId} href={href} onNavigate={onNavigate} />
    : <Page title="Campus rules"><Empty title="Choose an institution" /></Page>;
}

function CampusPolicyWorkspace({ schoolId, href, onNavigate }: { schoolId: string; href: string; onNavigate(href: string): void }) {
  const query = useApi<CampusPolicyAccess>(`/api/v1/schools/${encodeURIComponent(schoolId)}/campus-policy-access`, { staleTime: 0 });
  const writer = useSetupCommand(schoolId, href);
  const params = new URLSearchParams(href.split('?')[1] ?? '');
  const rawRule = params.get('rule'), campusId = params.get('campus_id') ?? undefined;
  const rule = ruleOptions.find(option => option.id === rawRule);
  const validRoute = params.getAll('rule').length <= 1 && params.getAll('campus_id').length <= 1
    && (rawRule === null || !!rule) && campusId !== '';
  const accessible = query.data?.school_id === schoolId && canRetainScopedRead(query.data, query.error) ? query.data : null;
  const scopedCampus = campusId && accessible ? accessible.campuses.find(campus => campus.id === campusId) : undefined;
  const campuses = campusId === undefined ? accessible?.campuses ?? [] : scopedCampus ? [scopedCampus] : [];
  const available = ruleOptions.filter(option => campuses.some(campus => canEdit(campus, option)));
  const editors = rule ? campuses.filter(campus => canEdit(campus, rule)) : [];
  const backHref = rawRule !== null ? campusPolicyHref({ ...(campusId && validRoute ? { campusId } : {}) }) : '/areas/timetable';
  return <Page title={rule?.title ?? 'Campus rules'} subtitle={validRoute ? scopedCampus?.name : undefined}
    refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <ScreenBack title={rawRule !== null ? 'Campus rules' : 'Timetable'} fallbackHref={backHref} preferFallback={rawRule !== null} priority={10} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />
    {!validRoute ? <Empty title="Choose one campus and rule" />
      : query.isPending ? <Loading />
      : !accessible ? <Empty title="Campus rules could not load" message={query.error?.message} onRetry={() => void query.refetch()} />
      : campusId !== undefined && !scopedCampus ? <Empty title="Campus rules are unavailable for this campus" />
      : <>
        {query.isError ? <Notice tone="warning" message="Refresh your campus access before making changes." /> : null}
        {rule ? !editors.length ? <Empty title={rule.unavailable} />
          : rule.id === 'terms' ? accessible.terms.length
            ? <CampusTermWindowFields key={href} schoolId={schoolId} campuses={editors} terms={accessible.terms} writer={writer} limited={query.isError} fixedCampusId={campusId} />
            : <Empty title="No institution terms" message="An institution term is needed before you can set campus dates." />
          : <CampusAttendanceWindowFields key={href} schoolId={schoolId} campuses={editors} writer={writer} limited={query.isError} kind={rule.id} fixedCampusId={campusId} />
          : available.length ? <ListGroup inset>{available.map((option, index) =>
            <Row key={option.id} title={option.title} detail={option.detail} variant="plain" separator={index > 0}
              attentionHref={campusPolicyHref({ rule: option.id, ...(campusId ? { campusId } : {}) })} onPress={() => onNavigate(campusPolicyHref({ rule: option.id, ...(campusId ? { campusId } : {}) }))} />
          )}</ListGroup> : <Empty title="No campus rule appointments" />}
      </>}
  </Page>;
}
