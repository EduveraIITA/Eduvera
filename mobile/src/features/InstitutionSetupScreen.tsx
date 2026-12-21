import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { InstitutionProfileSettings } from './setup/InstitutionProfileEditor';
import { institutionSettings } from '../lib/institution-first-setup';
import { useSession } from '../auth/SessionProvider';
import { campusReadiness } from '../lib/campus-topology';
import { countLabel, workspaceDateLabel } from '../lib/workspace-labels';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { useSetupSourceWriter } from './GovernanceScreen';
import type { Administration, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { useApi } from '../lib/query';
import { ScreenBack } from '../ui/BackNavigation';
import { Disclosure, Facts } from '../ui/DomainControls';
import { Empty, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { MoreToolBoundary } from './more/MoreToolBoundary';
import { InstitutionOperatingRules } from './InstitutionOperatingRules';
import { InstitutionPromotion } from './InstitutionPromotion';
import { SetupCommandStatus, useSetupCommand } from './SetupCommand';
type Props = { href: string; onNavigate(href: string): void };
const base = '/more/setup/institution';
export function InstitutionSetupScreen(props: Props) {
  const url = new URL(props.href, 'https://thatcampus.invalid');
  const settings = url.pathname === base && url.searchParams.get('view') === 'settings';
  return <MoreToolBoundary itemKey="institution" title="Institution setup">{({ manifest }) => settings
    ? <InstitutionProfileSettings href={props.href} schoolId={manifest.context.institution_id} />
    : <InstitutionWorkspace {...props} schoolId={manifest.context.institution_id} timeZone={manifest.context.time_zone} />}</MoreToolBoundary>;
}
function InstitutionWorkspace({ schoolId, timeZone, href, onNavigate }: Props & { schoolId: string; timeZone?: string | null }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const session = useSession(), settingsAvailable = session.environment.mode === 'live' && !session.publicDemo;
  const path = href.split('?')[0], section = path.endsWith('/operating-rules') ? 'rules' : path.endsWith('/promotion') ? 'promotion' : path.endsWith('/history') ? 'history' : path.endsWith('/readiness') ? 'readiness' : 'overview', params = new URLSearchParams(href.split('?')[1] ?? ''), rule = params.get('rule'), requestedSchool = params.get('school'), command = useSetupCommand(schoolId, href), query = useApi<Administration>(section === 'history' || section === 'promotion' ? `/api/v1/schools/${encodeURIComponent(schoolId)}/administration/${section === 'promotion' ? '?include=promotion' : ''}` : null), setup = useApi<InstitutionSetup>((section === 'overview' || section === 'readiness') ? `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/` : null);
  const writer = useSetupSourceWriter(command, query.isError || setup.isError);
  const title = section === 'rules' ? rule ? ({ attendance: 'Attendance rules', examinations: 'Examination day rules', events: 'Event attendance rules', 'campus-event-attendance': 'Campus event attendance', 'campus-event-observation': 'Campus event observations', 'campus-check-in': 'Campus QR check-in', 'campus-daily-deadline': 'Campus daily register deadline', coverage: 'Leave cover rules', departure: 'Departure & transport rules', messages: 'Messaging rules' }[rule] ?? 'Operating rules') : 'Operating rules' : section === 'promotion' ? 'Promote a class' : section === 'history' ? 'Administrative history' : section === 'readiness' ? 'Setup readiness' : 'Institution setup';
  return <Page title={title} refreshing={query.isRefetching || setup.isRefetching} onRefresh={section === 'rules' ? undefined : () => { if (section === 'overview' || section === 'readiness') void setup.refetch(); else void query.refetch(); }}><ScreenBack preferFallback fallbackHref={section === 'rules' && rule ? `${base}/operating-rules` : section === 'overview' ? '/more/setup' : base} title={section === 'rules' && rule ? 'Operating rules' : section === 'overview' ? 'Setup' : 'Institution setup'} disabled={writer.busy} />
    {requestedSchool && requestedSchool !== schoolId ? <Empty title="Your institution context has changed" message="Return to institution setup in the current campus before editing." /> : section === 'rules' ? <InstitutionOperatingRules schoolId={schoolId} rule={rule} onNavigate={onNavigate} /> : section === 'history' || section === 'promotion' ? <><SetupCommandStatus writer={writer} />{!query.data && query.isPending ? <Loading /> : !canRetainScopedRead(query.data, query.error) || query.data?.school.id !== schoolId ? <Empty title="Institution records could not load" message={query.error?.message} onRetry={() => void query.refetch()} /> : section === 'promotion' ? <>{query.isError ? <Notice tone="warning" message="The latest academic records could not refresh. Your promotion review is kept; refresh successfully before confirming." /> : null}<InstitutionPromotion schoolId={schoolId} data={query.data} writer={writer} /></> : <Section title="Administrative history">{query.data.audit.length ? query.data.audit.map(item => <Disclosure key={item.id} title={`${item.action.replaceAll('.', ' ')} · ${workspaceDateLabel(item.created_at, { locale, time: true, timeZone: timeZone ?? undefined })}`}><Facts items={[{ label: 'Recorded by', value: `${item.first_name} ${item.last_name}`.trim() }, { label: 'Record', value: item.target_id ?? 'Institution' }, ...Object.entries(item.metadata).filter(([key, value]) => ['reason', 'revision', 'name', 'count', 'kind', 'academic_year'].includes(key) && ['string', 'number'].includes(typeof value)).map(([key, value]) => ({ label: key.replaceAll('_', ' '), value: String(value) }))]} /></Disclosure>) : <Empty title="No administrative history recorded" />}</Section>}</> : <><SetupCommandStatus writer={writer} />{setup.isPending ? <Loading /> : setup.isError || setup.data?.school.id !== schoolId ? <Empty title="Institution setup could not load" message={setup.error?.message} onRetry={() => void setup.refetch()} /> : section === 'readiness' ? <InstitutionReadiness data={setup.data} onNavigate={onNavigate} /> : <><Disclosure title="Campus at a glance"><Facts items={[{ label: 'Institution', value: setup.data.school.name }, { label: 'Campuses', value: String(setup.data.summary.campuses) }, { label: 'Spaces', value: String(setup.data.summary.spaces) }, { label: 'Classes', value: String(setup.data.summary.classes) }, { label: 'Staff', value: String(setup.data.summary.staff) }]} /></Disclosure><ListGroup inset>{settingsAvailable ? <Row variant="plain" title="Institution settings" detail="Name, language, time zone and academic terms" attentionHref={institutionSettings} onPress={() => onNavigate(institutionSettings)} /> : null}<Row variant="plain" separator={settingsAvailable} title="Setup readiness" detail="Review campus foundations and what still needs setup" attentionHref={`${base}/readiness`} onPress={() => onNavigate(`${base}/readiness`)} /></ListGroup></>}
      {section === 'overview' ? <><Section title="Campus foundation"><ListGroup inset>{[['campus', 'Campus & spaces', 'Branches, buildings, rooms and equipment'], ['academics', 'Academic structure', 'Terms, classes and subjects'], ['operating-rules', 'Operating rules', 'Rules for attendance, messaging and other campus work'], ['promotion', 'Promote a class', 'Review and carry enrollments into the next term'], ['history', 'Administrative history', 'Audited configuration changes']].map(([path, title, detail], index) => <Row key={path} variant="plain" separator={index > 0} title={title} detail={detail} attentionHref={`${base}/${path}`} onPress={() => onNavigate(`${base}/${path}`)} />)}</ListGroup></Section><Section title="People and access"><ListGroup inset>{[['/more/setup/responsibilities', 'People & responsibilities', 'Staff assignments, roles and leave'], ['/more/setup/people/access', 'Account access', 'Membership and invitations']].map(([href, title, detail], index) => <Row key={href} variant="plain" separator={index > 0} title={title} detail={detail} attentionHref={href} onPress={() => onNavigate(href)} />)}</ListGroup></Section></> : null}
    </>}
  </Page>;
}


function InstitutionReadiness({ data, onNavigate }: { data: InstitutionSetup; onNavigate(href: string): void }) {
  const { campuses, unplacedClasses, unplacedStaff } = campusReadiness(data);
  return <>
    <Section title="By campus">
      {campuses.length ? <ListGroup inset>{campuses.map(({ campus, spaces, classes, staff }, index) =>
        <Row key={campus.id} variant="plain" separator={index > 0} title={campus.name}
          detail={[countLabel(spaces, 'space'), countLabel(classes, 'class', 'classes'), countLabel(staff, 'staff member')].join(' · ')}
          attentionHref={`${base}/campus?campus_id=${encodeURIComponent(campus.id)}`} onPress={() => onNavigate(`${base}/campus?campus_id=${encodeURIComponent(campus.id)}`)} />)}</ListGroup>
        : <Empty title="No active campuses" />}
      {unplacedClasses.length || unplacedStaff.length ? <ListGroup inset>
        {unplacedClasses.length ? <Row variant="plain" title="Classes without a campus"
          detail={countLabel(unplacedClasses.length, 'class', 'classes')}
          attentionHref={`${base}/campus?section=classes&placement=unassigned`} onPress={() => onNavigate(`${base}/campus?section=classes&placement=unassigned`)} /> : null}
        {unplacedStaff.length ? <Row variant="plain" title="Staff without a campus" separator={unplacedClasses.length > 0}
          detail={countLabel(unplacedStaff.length, 'staff member')}
          attentionHref={`${base}/campus?section=people&placement=unassigned`} onPress={() => onNavigate(`${base}/campus?section=people&placement=unassigned`)} /> : null}
      </ListGroup> : null}
    </Section>
    <Section title="Institution prerequisites">
      <ListGroup inset>{data.readiness.map((item, index) =>
        <Row key={item.key} variant="plain" separator={index > 0} title={item.label} detail={item.detail}
          status={item.complete ? 'Ready' : 'Needs setup'} statusTone={item.complete ? 'positive' : 'warning'} />)}</ListGroup>
    </Section>
  </>;
}
