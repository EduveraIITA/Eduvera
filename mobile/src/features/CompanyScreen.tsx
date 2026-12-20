import { useEffect, useState } from 'react';
import { Linking, Text } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import type { CompanyWorkspace, InstitutionApplication, Invitation, ReadyInvitation } from '../../../packages/contracts/src/onboarding';
import { useSession } from '../auth/SessionProvider';
import { nativeAuthDestination } from '../auth/auth-entry';
import { useApi } from '../lib/query';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Facts, InfoDisclosure } from '../ui/DomainControls';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { useTheme } from '../ui/theme';
import { useCompanyAction } from './company/useCompanyAction';
import { CompanyInstitutionForm } from './company/CompanyInstitutionForm';
import { CompanyAppFeedback } from './company/CompanyAppFeedback';
import { normalizeInstitutionCode } from '../lib/company-policy';

type Enquiry = { id: string; institution_name: string; full_name: string; institution_type: string; location: string; email: string; phone: string; student_count: number; message: string; notification_state: string; created_at: string; status: 'new' | 'contacted' | 'closed' };
export function CompanyScreen({ institutionId }: { institutionId?: string }) {
  const session = useSession();
  if (session.status === 'anonymous') return <Redirect href="/login?next=%2Fcompany" />;
  if (session.status !== 'authenticated') return <Page title="Company console"><Loading /></Page>;
  if (!session.companyOperator) return <Redirect href={nativeAuthDestination(session) as never} />;
  if (session.environment.mode !== 'live') return <Page title="Company console"><Notice message="Company and organisation verification controls are available in Live." /></Page>;
  return <CompanyWorkspaceView key={session.scopeKey} institutionId={institutionId} />;
}
function CompanyWorkspaceView({ institutionId }: { institutionId?: string }) {
  const session = useSession(), router = useRouter(), { colors } = useTheme();
  const [poll, setPoll] = useState<number | false>(false);
  const workspace = useApi<CompanyWorkspace>('/api/v1/company/workspace/', { refetchInterval: poll }), enquiries = useApi<{ enquiries: Enquiry[] }>('/api/v1/company/enquiries');
  useEffect(() => { setPoll(workspace.data?.invitations.some(item => ['queued', 'sending'].includes(item.delivery ?? '')) ? 2000 : false); }, [workspace.data]);
  const refresh = async () => { await workspace.refetch({ throwOnError: true }); }, action = useCompanyAction(refresh);
  const [search, setSearch] = useState(''), [creating, setCreating] = useState(false), [review, setReview] = useState<InstitutionApplication | null>(null), [invite, setInvite] = useState<ReadyInvitation | null>(null);
  const [decision, setDecision] = useState('approve'), [note, setNote] = useState(''), [code, setCode] = useState(''), [email, setEmail] = useState('');
  useScreenExitGuard({ blocked: action.busy, dirty: !!(review && (note || decision !== 'approve' || code !== review.requested_code)) || !!email });
  const data = workspace.isError ? undefined : workspace.data;
  function openReview(value: InstitutionApplication) { if (action.locked) return; setReview(value); setDecision('approve'); setCode(value.requested_code); setNote(''); }
  async function saveReview() { if (!review || !data?.applications.some(item => item.id === review.id && item.revision === review.revision) || decision !== 'approve' && !note.trim()) return; const result = await action.run('Organisation verification decision', `/api/v1/company/institution-applications/${review.id}/review/`, { action: decision, note, ...(decision === 'approve' ? { institution_code: normalizeInstitutionCode(code) } : {}) }); if (result) { setReview(null); setNote(''); } }
  async function inviteAdministrator(school: string) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return; const result = await action.run<ReadyInvitation>('Administrator invitation', `/api/v1/company/institutions/${school}/admin-invitations/`, { email: email.trim() }); if (result) { setInvite(result); setEmail(''); } }
  const title = creating ? 'Create institution' : review ? 'Organisation review' : institutionId ? data?.schools.find(item => item.id === institutionId)?.name ?? 'Institution' : 'Institutions';
  return <Page title={title} refreshing={workspace.isRefetching} onRefresh={() => { void refresh(); }}>
    {creating || review ? <ScreenBack title="Institutions" onPress={() => { setCreating(false); setReview(null); setNote(''); }} disabled={action.busy} /> : institutionId ? <ScreenBack title="Institutions" fallbackHref="/company" /> : null}
    {action.error ? <Notice tone="danger" message={action.error} /> : null}{action.phase ? <><Notice tone="warning" message={`${action.label}: ${action.phase === 'accepted' ? 'saved; refresh only' : 'result unconfirmed'}. No request has been repeated.`} /><ControlButton title="Check current company records" busy={action.busy} onPress={() => { void action.check(); }} /></> : null}
    {workspace.isPending ? <Loading /> : !data ? <Empty title="Company access could not be confirmed" message={workspace.error?.message} onRetry={() => { void refresh(); }} /> : creating ? <CompanyInstitutionForm locked={action.locked} busy={action.busy} run={action.run} errorDetails={action.details} onCreated={value => { setInvite(value); setCreating(false); }} onExisting={id => { setCreating(false); router.push(`/company/institutions/${id}` as never); }} /> : review ? <>
      <Facts items={[{ label: 'Organisation', value: review.institution_name }, { label: 'Applicant', value: `${review.first_name ?? ''} ${review.last_name ?? ''} · ${review.applicant_email ?? ''}` }, { label: 'Authority', value: review.applicant_role_title }, { label: 'Reference', value: `${review.regulator_type.replaceAll('_', ' ')} · ${review.regulator_reference}` }, { label: 'Location', value: `${review.district}, ${review.state_code}` }, { label: 'Website', value: review.website || 'Not provided' }]} />
      <ChoiceMenu label="Decision" value={decision} options={[{ value: 'approve', label: 'Approve organisation verification' }, { value: 'request_information', label: 'Request more information' }, { value: 'reject', label: 'Reject application' }]} onChange={setDecision} disabled={action.locked} />
      {decision === 'approve' ? <Field label="Institution code" placeholder="e.g. NLC" value={code} onChangeText={setCode} onBlur={() => setCode(normalizeInstitutionCode(code))} maxLength={32} editable={!action.locked} /> : null}
      <Field label={decision === 'approve' ? 'Review note (optional)' : 'Review note'} value={note} onChangeText={setNote} multiline editable={!action.locked} maxLength={4000} />
      <Notice message="Approval verifies the existing workspace. Campus records still require their own access." />
      <Button title={decision === 'approve' ? 'Approve verification' : decision === 'reject' ? 'Reject application' : 'Send information request'} busy={action.busy} disabled={action.locked || decision !== 'approve' && !note.trim() || decision === 'approve' && normalizeInstitutionCode(code).length < 2} onPress={() => { void saveReview(); }} />
    </> : <>
      {invite ? <Notice tone={invite.delivery === 'email_accepted' ? 'success' : 'info'} message={invitationDelivery(invite.delivery)} /> : null}
      {!institutionId ? <Button title="Create institution" disabled={action.locked} onPress={() => setCreating(true)} /> : null}
      {!institutionId ? <CompanyAppFeedback /> : null}
      {!institutionId ? <Section title="Organisation applications">{data.applications.length ? <ListGroup inset>{data.applications.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} icon="verification" title={item.institution_name} detail={`${item.institution_kind} · ${item.district}, ${item.state_code}\n${item.first_name ?? ''} ${item.last_name ?? ''} · ${item.applicant_email ?? ''}`} status={item.status.replaceAll('_', ' ')} onPress={['submitted','needs_information'].includes(item.status) && !action.locked ? () => openReview(item) : undefined} />)}</ListGroup> : <Empty title="No organisation applications are waiting" />}</Section> : null}
      {!institutionId ? <SearchField label="Find institution" value={search} onChangeText={setSearch} onClear={() => setSearch('')} placeholder="Name or code" /> : null}
      {data.schools.filter(item => (!institutionId || item.id === institutionId) && `${item.name} ${item.code}`.toLowerCase().includes(search.toLowerCase())).map(item => <Section key={item.id} title={item.name}><Row title={`${item.institution_kind} · ${item.code}`} detail={`${item.admin_count} active administrators · ${item.pending_admins} pending invitations`} status={item.onboarding_status?.replaceAll('_', ' ') ?? (item.admin_count ? 'Active' : 'Awaiting admin')} onPress={!institutionId ? () => router.push(`/company/institutions/${item.id}` as never) : undefined} />{institutionId ? <><Field label="Administrator email" placeholder="name@example.com" value={email} onChangeText={setEmail} keyboardType="email-address" maxLength={254} editable={!action.locked} /><Button title="Create admin invitation" busy={action.busy} disabled={action.locked || !email.trim()} onPress={() => { void inviteAdministrator(item.id); }} /></> : null}</Section>)}
      {!data.schools.length ? <Empty title="No institutions yet" message="Create the first school or college." /> : null}
      <Section title="Admin invitations">{data.invitations.filter(item => !institutionId || item.school_id === institutionId).map(item => { const state = invitationState(item); return <Section key={item.id} title={item.school_name ?? 'Institution'}><Row title={item.email} detail={`Expires ${new Date(item.expires_at).toLocaleString()}\n${invitationDelivery(item.delivery)}`} status={state} />{['Pending','Expired'].includes(state) ? <ControlButton title="Resend invitation email" disabled={action.locked || ['queued','sending'].includes(item.delivery ?? '')} onPress={() => { void action.run<ReadyInvitation>('Resend administrator invitation', `/api/v1/company/institutions/${item.school_id}/admin-invitations/${item.id}/resend/`, {}).then(value => { if (value) setInvite(value); }); }} /> : null}{state === 'Pending' ? <ControlButton title="Revoke invitation" kind="danger" disabled={action.locked} onPress={() => { void action.run('Revoke administrator invitation', `/api/v1/company/institutions/${item.school_id}/admin-invitations/${item.id}/revoke/`, {}); }} /> : null}</Section>; })}{!data.invitations.length ? <Empty title="No admin invitations created yet" /> : null}</Section>
      {!institutionId ? <InfoDisclosure title="Demo enquiries">{enquiries.isPending ? <Loading /> : enquiries.isError ? <Empty title="Enquiries could not load" onRetry={() => { void enquiries.refetch(); }} /> : enquiries.data?.enquiries.map(item => <Section key={item.id} title={item.institution_name}><Row title={item.full_name} detail={`${item.institution_type} · ${item.location}\n${item.student_count.toLocaleString()} students · ${new Date(item.created_at).toLocaleString()}\nEmail: ${item.notification_state || 'queued'}`} /><Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{item.message}</Text><ControlButton title={item.email} onPress={() => { void Linking.openURL(`mailto:${item.email}`); }} /><ControlButton title={item.phone} onPress={() => { void Linking.openURL(`tel:${item.phone.replace(/[^+0-9]/g,'')}`); }} /><ChoiceMenu label={`Status for ${item.institution_name}`} value={item.status} options={[{ value:'new',label:'New' },{ value:'contacted',label:'Contacted' },{ value:'closed',label:'Closed' }]} disabled={action.locked} onChange={value => { void action.run('Enquiry status', `/api/v1/company/enquiries/${item.id}/status`, {status:value}).then(async saved => { if(saved) await enquiries.refetch(); }); }} /></Section>)}</InfoDisclosure> : null}
      <ControlButton title="Sign out" disabled={action.busy} onPress={() => { void session.logout(); }} />
    </>}
  </Page>;
}
function invitationState(item: Invitation) { return item.accepted_at ? 'Accepted' : item.revoked_at ? 'Revoked' : Date.parse(item.expires_at) > Date.now() ? 'Pending' : 'Expired'; }
function invitationDelivery(value: string | null | undefined) { return value === 'email_accepted' ? 'Invitation email sent. App access remains pending until the recipient accepts.' : value === 'queued' || value === 'sending' ? 'Sending invitation email in the background…' : value === 'failed' ? 'Invitation email failed. Check email settings before resending.' : value === 'unknown' ? 'Email delivery is unconfirmed. Check the recipient’s inbox before resending.' : value === 'cancelled' ? 'Invitation email cancelled.' : 'Email sending is unavailable. The invitation has not been reported as delivered.'; }
