import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { workspaceDateLabel } from '../lib/workspace-labels';
import * as Crypto from 'expo-crypto';
import { useRef, useState } from 'react';
import { canRetainScopedRead, runFromScopedRead } from '../lib/scoped-read-policy';
import { Switch, Text, View } from 'react-native';
import type { GovernanceWorkspace, PolicyFamily, RegulatoryProfile } from '../../../packages/contracts/src/wire/features/governance/api';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { Alert } from '../ui/Alert';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Disclosure, Facts } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { CountryChoice } from '../ui/InstitutionGeographyFields';
import { Button, Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { useTheme } from '../ui/theme';
import { SetupCommandStatus, useSetupCommand, type SetupWriter } from './SetupCommand';
import { setupDay } from './SetupCommandPolicy';
type Props = { href: string; onNavigate: (href: string) => void };
const base = '/more/governance';
function effectiveWindow(from: string | null, until: string | null, timeZone?: string, locale?: string | null) {
  const day = (value: string) => workspaceDateLabel(value, { locale, timeZone });
  return `${from ? day(from) : 'Not dated'} – ${until ? day(until) : 'Open ended'}`;
}
const label = (value: string) => value === 'member' ? 'Campus members' : value.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
const staffBands = [
  { value: '0_9', label: '0–9' }, { value: '10_49', label: '10–49' }, { value: '50_99', label: '50–99' },
  { value: '100_249', label: '100–249' }, { value: '250_plus', label: '250+' },
];
const profileFieldExamples = {
  state_code: 'e.g. CA or MH',
  district: 'e.g. Central district',
  recognition_reference: 'e.g. Recognition order 24/2026',
  affiliation_reference: 'e.g. Affiliation letter 08/2026',
} as const;
const auditLabels: Record<string, string> = {
  'governance.profile.updated': 'Regulatory profile updated', 'governance.policy.published': 'Policy published',
  'governance.policy.draft_saved': 'Policy draft saved', 'governance.policy.submitted': 'Policy submitted for review',
  'governance.policy.rejected': 'Policy returned for changes', 'governance.policy.acknowledged': 'Policy acknowledged',
};
const auditLabel = (value: string) => auditLabels[value] ?? label(value.replace(/^governance\./u, '').replaceAll('.', ' '));
const options = (values: readonly string[]) => values.map(value => ({ value, label: label(value) }));
const list = (value: string, upper = false) => [...new Set(value.split(',').map(value => upper ? value.trim().toUpperCase() : value.trim().toLowerCase()).filter(Boolean))];
export function SetupToggle({ title, value, onChange, disabled }: { title: string; value: boolean; onChange(value: boolean): void; disabled?: boolean }) { return <Row title={title}><Switch accessibilityLabel={title} value={value} onValueChange={onChange} disabled={disabled} /></Row>; }
export function useSetupSourceWriter(writer: SetupWriter, paused: boolean): SetupWriter {
  const latest = useRef({ paused, run: writer.run }); latest.current = { paused, run: writer.run };
  return { ...writer, locked: writer.locked || paused, run: input => runFromScopedRead(() => latest.current, input, undefined) };
}
export function GovernanceScreen({ href, onNavigate }: Props) {
  const { schoolId, environment, scopeKey } = useSession();
  if (!schoolId || environment.unavailable) return <Page title="Policies & governance"><Empty title="Current institution access is required" message="Recover the selected Simulation or return to an available institution." /></Page>;
  return <GovernanceWorkspaceScreen key={scopeKey} schoolId={schoolId} href={href} onNavigate={onNavigate} />;
}
function GovernanceWorkspaceScreen({ schoolId, href, onNavigate }: Props & { schoolId: string }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const query = useApi<GovernanceWorkspace>(`/api/v1/schools/${encodeURIComponent(schoolId)}/governance/workspace/`), command = useSetupCommand(schoolId, href), writer = useSetupSourceWriter(command, query.isError), navigation = useCampusNavigation(href), params = new URLSearchParams(href.split('?')[1] ?? ''), section = params.get('section') ?? 'authority', selected = params.get('policy'), newPolicy = params.get('create') === 'policy', ruleId = params.get('rule');
  const data = canRetainScopedRead(query.data, query.error) ? query.data : undefined, family = data?.families.find(item => item.id === selected), rule = data?.authority.rules.find(item => item.id === ruleId);
  const registerPolicy = !!selected && section === 'register';
  const go = (section: string, key?: string, id?: string) => onNavigate(`${base}?${new URLSearchParams({ section, ...(key && id ? { [key]: id } : {}) })}`);
  return <Page title={newPolicy ? 'New institution policy' : selected ? family?.work_title ?? family?.title ?? 'Policy' : ruleId ? rule?.title ?? 'Decision rule' : 'Policies & governance'} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <ScreenBack fallbackHref={newPolicy || selected || ruleId ? `${base}?section=${section}` : '/more'} title={registerPolicy || newPolicy ? 'Back to policies' : selected || ruleId ? 'Governance' : 'More'} titleWhenReturningToFallback={registerPolicy} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />{query.isError && data ? <Notice tone="warning" message="Latest governance records could not refresh. Your edits are kept; refresh successfully before saving." /> : null}
    {!data && query.isPending ? <Loading /> : !data && query.isError ? <Empty title="Governance could not load" message={query.error.message} onRetry={() => void query.refetch()} /> : data?.profile.school_id !== schoolId ? <Empty title="Institution source could not be verified" /> : newPolicy ? <CustomPolicyEditor writer={writer} onSaved={id => navigation.complete(`${base}?section=register&policy=${id}`)} /> : selected ? family ? <PolicyEditor key={`${family.id}:${family.work_version_id ?? 'new'}`} family={family} writer={writer} onSaved={() => navigation.complete(`${base}?section=register`)} /> : <Empty title="Policy family is unavailable" /> : ruleId ? rule ? <Section title="Institution decision rule"><Facts items={[{ label: 'Status', value: label(rule.status) }, { label: 'Category', value: label(rule.category) }, { label: 'Initiation', value: rule.initiation_summary }, { label: 'Review', value: rule.review_summary }, { label: 'Decision', value: rule.decision_summary }, { label: 'Execution', value: rule.execution_summary }, { label: 'Decision mode', value: label(rule.decision_mode) }, { label: 'Conditions', value: rule.conditions_summary }, { label: 'Material fields', value: rule.material_fields.map(label).join(', ') }, { label: 'Decision office', value: rule.decision_office_title ?? 'None recorded' }, { label: 'Decision body', value: rule.decision_body_title ?? 'None recorded' }, { label: 'Mandate', value: `${rule.mandate_title ?? 'None recorded'}${rule.mandate_status ? ` · ${rule.mandate_status}` : ''}` }, { label: 'Effective', value: effectiveWindow(rule.effective_from, rule.effective_until, data.timezone, locale) }]} /><Notice message="A suggested rule does not grant decision authority. The owning workflow must verify current mandates." /></Section> : <Empty title="Decision rule is unavailable" /> : <>
      <ChoiceMenu showLabel label="Governance section" value={section} options={options(['authority', 'register', 'profile', 'history'])} onChange={value => go(value)} disabled={writer.busy} />
      {section === 'profile' ? <RegulatoryProfileEditor key={data.profile.school_id} profile={data.profile} suggestedCountry={data.suggested_country_code} writer={writer} onSaved={() => navigation.complete(`${base}?section=register`)} /> : section === 'history' ? <Section title="Governance history">{data.audits.length ? data.audits.map(audit => <Disclosure key={audit.id} title={`${auditLabel(audit.action)} · ${workspaceDateLabel(audit.created_at, { locale, time: true, timeZone: data.timezone })}`}><Facts items={[{ label: 'Recorded by', value: `${audit.first_name} ${audit.last_name}`.trim() }, { label: 'Record', value: label(audit.target_type) }, ...Object.entries(audit.metadata).filter(([key, value]) => ['version', 'revision', 'reason', 'institution_kind', 'source_state', 'legal_operator_name'].includes(key) && ['string', 'number'].includes(typeof value)).map(([key, value]) => ({ label: label(key), value: String(value) }))]} /></Disclosure>) : <Empty title="No governance history recorded" />}</Section> : section === 'register' ?
        <><Button title="Create institution policy" disabled={writer.locked} onPress={() => go('register', 'create', 'policy')} /><PolicyRegister families={data.families} metrics={data.metrics} busy={writer.busy} onPolicy={id => go('register', 'policy', id)} onReviewProfile={() => go('profile')} /></>
      : <>
        <Notice message="App access and the descriptive organization chart do not create institutional decision authority." />
        {data.authority.issues.map(issue => <Notice key={issue.code} tone="warning" message={`${issue.label}: ${issue.count}`} />)}
        {!data.authority.sources.some(source => source.code !== 'staff_leave_delegation') ? <AuthorityDraft writer={writer} onSaved={() => navigation.complete(base)} /> : null}
        <Section title="Authority sources">{data.authority.sources.map(source => <Disclosure key={source.id} title={`${source.title} · ${label(source.verification_state)}`}><Facts items={[{ label: 'Issuer', value: source.issuer }, { label: 'Kind', value: label(source.source_kind) }, { label: 'Jurisdiction', value: source.jurisdiction }, { label: 'Reference', value: source.reference || 'Not recorded' }, { label: 'Provision', value: source.provision || 'Not recorded' }, { label: 'Evidence reference', value: source.evidence_reference || 'Not recorded' }, { label: 'Effective', value: effectiveWindow(source.effective_from, source.effective_until, data.timezone, locale) }, { label: 'Revision', value: String(source.revision) }]} /></Disclosure>)}</Section>
        <Section title="Offices and appointments">{data.authority.offices.map(office => <Row key={office.id} title={office.title} detail={`${office.purpose}\n${[office.first_name, office.last_name].filter(Boolean).join(' ') || 'No holder recorded'} · ${office.appointment_status ?? 'No appointment'}`} status={`${label(office.status)} · ${office.starts_on ? workspaceDateLabel(office.starts_on, { locale }) : 'Not dated'} – ${office.ends_on ? workspaceDateLabel(office.ends_on, { locale }) : 'Open ended'}`} />)}</Section>
        <Section title="Decision bodies">{data.authority.bodies.map(body => <Row key={body.id} title={body.title} detail={`${body.purpose}\n${body.filled_seats} of ${body.seat_count} seats filled`} status={`${label(body.status)} · ${body.collective_authority ? 'Collective authority recorded' : 'Descriptive body'}`} />)}</Section>
        <Section title="Decision rules"><ControlButton title="Set up staff leave approval" disabled={writer.busy} onPress={() => onNavigate('/more/setup/responsibilities?section=policies')} />{data.authority.rules.map(rule => <Row key={rule.id} title={rule.title} detail={rule.decision_summary} status={label(rule.status)} onPress={() => go('authority', 'rule', rule.id)} />)}</Section>
      </>}
    </>}
  </Page>;
}
function CustomPolicyEditor({ writer, onSaved }: { writer: SetupWriter; onSaved(id: string): void }) {
  const [id] = useState(() => Crypto.randomUUID()), [title, setTitle] = useState(''), [risk, setRisk] = useState('standard'), [saved, setSaved] = useState(false);
  useScreenExitGuard({ dirty: !saved && !writer.pending && !!title.trim(), message: 'Discard this new policy?' });
  return <Section title="Policy details">
    <Field label="Policy name" placeholder="e.g. Laboratory access and safety" value={title} onChangeText={setTitle} maxLength={180} editable={!writer.locked} />
    <ChoiceMenu label="Review level" value={risk} options={[{ value: 'standard', label: 'Standard review' }, { value: 'high', label: 'High risk / independent review' }]} onChange={setRisk} disabled={writer.locked} />
    <Notice message="Create a draft, then write the policy, select its audience and submit it for review." />
    <Button title="Create policy draft" disabled={writer.locked || title.trim().length < 3} onPress={() => {
      void writer.run({ operation: 'customPolicy', resource: id, method: 'POST', body: { family_id: id, title: title.trim(), risk_level: risk } }).then(result => {
        if (result) { setSaved(true); onSaved(id); }
      });
    }} />
  </Section>;
}
function PolicyRegister({ families, metrics, busy, onPolicy, onReviewProfile }: { families: GovernanceWorkspace['families']; metrics: GovernanceWorkspace['metrics']; busy: boolean; onPolicy(id: string): void; onReviewProfile(): void }) {
  const matchingFamilies = families.filter(item => item.applicable);
  const retainedFamilies = families.filter(item => !item.applicable && (item.work_version_id || item.current_version_id));
  return <>
    {matchingFamilies.length ? <>
      <Facts items={[{ label: 'Applicable', value: String(metrics.applicable) }, { label: 'Published', value: String(metrics.published) }, { label: 'In review', value: String(metrics.in_review) }, { label: 'Review due', value: String(metrics.review_due) }]} />
      <Section title="Applicable policy register">
      {matchingFamilies.map(item => <Row key={item.id} title={item.title} detail={`${label(item.category)} · ${item.risk_level === 'high' ? 'Independent review may be required' : 'Standard review'}`} status={item.work_status ? `${label(item.work_status)} · version ${item.work_version}` : item.current_version ? `Published · version ${item.current_version}` : 'No approved version'} onPress={() => onPolicy(item.id)} />)}
      </Section>
    </> : <>
      <Empty title={families.length ? 'No policy templates match this regulatory profile' : 'No policy families are available'} />
      {families.length ? <Button title="Review institution profile" kind="secondary" disabled={busy} onPress={onReviewProfile} /> : null}
    </>}
    {retainedFamilies.length ? <Disclosure title="Existing policies outside the current profile">{retainedFamilies.map(item =>
      <Row key={item.id} title={item.title} detail={item.work_status ? `Saved ${label(item.work_status).toLowerCase()}` : `Published · version ${item.current_version}`} onPress={() => onPolicy(item.id)} />
    )}</Disclosure> : null}
  </>;
}
function AuthorityDraft({ writer, onSaved }: { writer: SetupWriter; onSaved(): void }) {
  const { schoolId } = useSession(), [operator, setOperator] = useState(''), [lead, setLead] = useState(''), [self, setSelf] = useState(false), [basis, setBasis] = useState(''), [reference, setReference] = useState('');
  useScreenExitGuard({ dirty: !writer.pending && !!(operator || lead || basis || reference), message: 'Discard these unsaved authority-source details?' });
  return <Section title="Prepare institution authority"><Notice message="Record the legal operator, lead officeholder and source of authority. This prepares the institution record; it does not approve an institutional decision or certify recognition." />
    <Field label="Legal operator" placeholder="e.g. Cedar Education Trust" value={operator} onChangeText={setOperator} maxLength={180} editable={!writer.locked} />
    <Field label="Lead officeholder" placeholder="e.g. Asha Rao" value={lead} onChangeText={setLead} maxLength={180} editable={!writer.locked} /><SetupToggle title="I am the named current officeholder" value={self} onChange={setSelf} disabled={writer.locked} />
    <Field label="Authority basis title" placeholder="e.g. Board resolution" value={basis} onChangeText={setBasis} maxLength={180} editable={!writer.locked} />
    <Field label="Authority reference" placeholder="e.g. Resolution 12/2026" value={reference} onChangeText={setReference} maxLength={240} editable={!writer.locked} /><Button title="Review authority draft" disabled={writer.locked || operator.trim().length < 2 || lead.trim().length < 2 || basis.trim().length < 3} onPress={() => Alert.alert('Prepare this authority record?', `${operator.trim()}\nLead: ${lead.trim()}\nBasis: ${basis.trim()}\n${reference.trim() || 'No reference supplied'}`, [{ text: 'Keep editing', style: 'cancel' }, { text: 'Prepare draft', onPress: () => { void writer.run({ operation: 'authorityDraft', resource: schoolId!, method: 'POST', body: { legal_operator_name: operator.trim(), lead_officeholder_name: lead.trim(), lead_is_current_user: self, authority_basis_title: basis.trim(), authority_reference: reference.trim() } }).then(result => { if (result) { setOperator(''); setLead(''); setBasis(''); setReference(''); onSaved(); } }); } }])} /></Section>;
}
function PolicyEditor({ family, writer, onSaved }: { family: PolicyFamily; writer: SetupWriter; onSaved(): void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const { user } = useSession(), { colors } = useTheme(), [source] = useState(family), [title, setTitle] = useState(family.work_title ?? family.title), [summary, setSummary] = useState(family.work_summary ?? family.current_summary ?? ''), [body, setBody] = useState(family.work_body_markdown ?? ''), [roles, setRoles] = useState(family.work_audience_roles ?? family.default_audiences), [ack, setAck] = useState(family.work_requires_acknowledgement ?? family.default_requires_acknowledgement), [effective, setEffective] = useState(family.work_effective_on ?? ''), [reviewDue, setReviewDue] = useState(family.work_review_due_on ?? ''), [note, setNote] = useState(family.work_source_note ?? ''), [reviewNote, setReviewNote] = useState(''), [override, setOverride] = useState(''), [saved, setSaved] = useState(false);
  const stale = family.work_version_id !== source.work_version_id || family.work_revision !== source.work_revision || family.current_revision !== source.current_revision, reviewing = source.work_status === 'in_review', locked = writer.locked || stale;
  const edited = title !== (source.work_title ?? source.title) || summary !== (source.work_summary ?? source.current_summary ?? '') || body !== (source.work_body_markdown ?? '') || JSON.stringify(roles) !== JSON.stringify(source.work_audience_roles ?? source.default_audiences) || ack !== (source.work_requires_acknowledgement ?? source.default_requires_acknowledgement) || effective !== (source.work_effective_on ?? '') || reviewDue !== (source.work_review_due_on ?? '') || note !== (source.work_source_note ?? '') || !!reviewNote || !!override;
  useScreenExitGuard({ dirty: !saved && !writer.pending && edited, message: 'Discard unsaved policy changes?' });
  const run = (operation: 'policyDraft' | 'policySubmit' | 'policyReview', values: Record<string, unknown>) => { void writer.run({ operation, resource: operation === 'policyDraft' ? source.code : source.work_version_id!, method: 'POST', body: values, proof: { familyId: source.id, ...(source.work_version_id ? { versionId: source.work_version_id } : {}) } }).then(result => { if (result) { setSaved(true); onSaved(); } }); };
  if (!family.applicable && !reviewing) return <>
    <Notice message="This policy template is unavailable for the current regulatory profile." />
    {source.current_version ? <Facts items={[{ label: 'Published version', value: String(source.current_version) }]} /> : null}
    {source.work_version ? <Section title={source.work_title ?? 'Saved draft'}>
      <Text selectable style={{ color: colors.ink }}>{source.work_summary}{'\n\n'}{source.work_body_markdown}</Text>
    </Section> : null}
  </>;
  return <>
    {stale ? <Notice tone="warning" message="This policy source changed. Return to the register and reopen its current version. Your local draft is kept until you leave." /> : null}
    {family.applicable && family.guidance ? <Notice message={family.guidance} /> : !family.applicable ? <Notice message="This policy template is unavailable for the current regulatory profile." /> : null}<Facts items={[{ label: 'Work version', value: source.work_version ? `${source.work_version} · ${label(source.work_status ?? '')} · revision ${source.work_revision}` : 'New draft' }, { label: 'Published version', value: source.current_version ? String(source.current_version) : 'None' }, { label: 'Review', value: source.risk_level === 'high' ? 'High risk; independent review rules apply' : 'Standard review' }]} />
    {family.applicable && Array.isArray(family.source_references) && family.source_references.length ? <Disclosure title="Sources and institution guidance">{(Array.isArray(family.source_references) ? family.source_references : []).map(reference => <Text selectable key={reference.url} style={{ color: colors.ink }}>{reference.label}{'\n'}{reference.url}</Text>)}</Disclosure> : null}
    {reviewing ? <><Text style={{ color: colors.ink, fontSize: 16, lineHeight: 25 }} selectable>{source.work_summary}{'\n\n'}{source.work_body_markdown}</Text><Facts items={[{ label: 'Audience', value: (source.work_audience_roles ?? []).map(label).join(', ') }, { label: 'Acknowledgement', value: source.work_requires_acknowledgement ? 'Required' : 'Not required' }, { label: 'Effective', value: source.work_effective_on ? workspaceDateLabel(source.work_effective_on, { locale }) : 'Publication day' }, { label: 'Review due', value: source.work_review_due_on ? workspaceDateLabel(source.work_review_due_on, { locale }) : 'Not set' }, { label: 'Institution source note', value: source.work_source_note ?? '' }]} />{family.applicable && source.work_submitted_by === user?.id ? <Notice tone="warning" message="You submitted this version. Publication requires an explicit exception reason; high-risk policies may require another administrator. The service rechecks review authority." /> : null}<Field label="Review decision note" value={reviewNote} onChangeText={setReviewNote} multiline maxLength={1000} editable={!locked} />{family.applicable ? <Field label="Same-author exception reason, if applicable" value={override} onChangeText={setOverride} multiline maxLength={1000} editable={!locked} /> : null}{(['publish', 'reject'] as const).filter(decision => decision === 'reject' || family.applicable).map(decision => <Button key={decision} title={decision === 'publish' ? 'Review and publish this version' : 'Return for changes'} kind={decision === 'reject' ? 'secondary' : 'primary'} disabled={locked || reviewNote.trim().length < 5 || decision === 'publish' && source.work_submitted_by === user?.id && override.trim().length < 20} onPress={() => Alert.alert(decision === 'publish' ? 'Publish this exact version?' : 'Return this version to draft?', `${source.work_title}\nVersion ${source.work_version} · revision ${source.work_revision}\n${reviewNote.trim()}`, [{ text: 'Cancel', style: 'cancel' }, { text: decision === 'publish' ? 'Publish' : 'Return to draft', onPress: () => run('policyReview', { decision, expected_revision: source.work_revision, note: reviewNote.trim(), override_reason: override.trim() }) }])} />)}</> : <Section title="Policy draft">
      <Field label="Policy title" value={title} onChangeText={setTitle} maxLength={180} editable={!locked} />
      <Field label="Summary" placeholder="e.g. Who this policy covers and when it applies" value={summary} onChangeText={setSummary} multiline maxLength={600} editable={!locked} />
      <Field label="Policy text" placeholder="e.g. Report concerns to the designated office for review." value={body} onChangeText={setBody} multiline maxLength={50000} editable={!locked} />
      <View style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }}>Audience</Text><View style={{ backgroundColor: colors.surfaceSoft, borderRadius: 16, paddingHorizontal: 16 }}>{['admin', 'staff', 'guardian', 'student', 'member'].map(role => <View key={role} style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><Text style={{ color: colors.ink, fontSize: 15, flex: 1 }}>{label(role)}</Text><Switch accessibilityLabel={`${label(role)} audience`} value={roles.includes(role)} onValueChange={value => setRoles(value ? [...roles, role] : roles.filter(item => item !== role))} disabled={locked} /></View>)}</View></View>
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><Text style={{ color: colors.ink, fontSize: 15, flex: 1 }}>Require acknowledgement of this version</Text><Switch accessibilityLabel="Require acknowledgement of this version" value={ack} onValueChange={setAck} disabled={locked} /></View><TemporalField locale={locale} label="Effective on (optional)" mode="date" value={effective} onChange={setEffective} disabled={locked} />{effective ? <ControlButton title="Remove fixed effective date" disabled={locked} onPress={() => setEffective('')} /> : null}<TemporalField locale={locale} label="Review due on (optional)" mode="date" value={reviewDue} onChange={setReviewDue} disabled={locked} />{reviewDue ? <ControlButton title="Remove fixed review date" disabled={locked} onPress={() => setReviewDue('')} /> : null}
      <Field label="Institution source note" placeholder="e.g. Board minutes, item 4" value={note} onChangeText={setNote} multiline maxLength={1000} editable={!locked} />
      <Button title="Save policy draft" disabled={locked || title.trim().length < 3 || !roles.length || !!effective && !setupDay(effective) || !!reviewDue && (!setupDay(reviewDue) || !!effective && reviewDue < effective)} onPress={() => run('policyDraft', { title: title.trim(), summary: summary.trim(), body_markdown: body.trim(), audience_roles: roles, requires_acknowledgement: ack, effective_on: effective || null, review_due_on: reviewDue || null, source_note: note.trim(), ...(source.work_version_id ? { expected_revision: source.work_revision } : {}) })} />
      {source.work_version_id ? <Button title="Submit saved version for review" kind="secondary" disabled={locked || edited || (source.work_body_markdown?.trim().length ?? 0) < 40 || (source.work_summary?.trim().length ?? 0) < 12} onPress={() => Alert.alert('Submit this saved version?', 'Save all edits first. This version will be locked while awaiting review.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Submit for review', onPress: () => run('policySubmit', { expected_revision: source.work_revision }) }])} /> : null}
    </Section>}
  </>;
}
function RegulatoryProfileEditor({ profile, suggestedCountry, writer, onSaved }: { profile: RegulatoryProfile; suggestedCountry?: string | null; writer: SetupWriter; onSaved(): void }) {
  const { colors } = useTheme();
  const [source] = useState(() => ({ ...profile, country_code: profile.country_code || suggestedCountry || '' }));
  const [draft, setDraft] = useState(source), [education, setEducation] = useState(profile.education_levels.join(', ')), [regulators, setRegulators] = useState(profile.regulator_codes.join(', ')), [saved, setSaved] = useState(false);
  const stale = profile.revision !== source.revision, locked = writer.locked || stale, changed = JSON.stringify(draft) !== JSON.stringify(source) || education !== source.education_levels.join(', ') || regulators !== source.regulator_codes.join(', ');
  useScreenExitGuard({ dirty: !saved && !writer.pending && changed, message: 'Discard this unsaved regulatory profile?' });
  const set = <K extends keyof RegulatoryProfile>(key: K, value: RegulatoryProfile[K]) => setDraft(current => ({ ...current, [key]: value }));
  const levels = list(education), codes = list(regulators, true);
  const missing = draft.institution_kind === 'unspecified' ? 'Choose an institution type.'
    : !/^[A-Z]{2}$/.test(draft.country_code) ? 'Choose the regulatory country or territory.'
    : !levels.length ? 'Add at least one education level.'
    : levels.length > 12 || levels.some(value => !/^[a-z][a-z0-9_]{1,39}$/.test(value)) ? 'Use up to 12 education level codes, such as primary or secondary, separated by commas.'
    : codes.length > 12 || codes.some(value => value.length > 48) ? 'Use up to 12 board or regulator codes, each no more than 48 characters.'
    : draft.reviewed_on && !setupDay(draft.reviewed_on) ? 'Choose a valid review date.' : '';
  return <Section title="Institution regulatory profile"><Notice message="Confirm the country or territory that governs your institution’s policies." />{stale ? <Notice tone="warning" message="The profile changed elsewhere. Reopen the current profile before saving." /> : null}
    <CountryChoice label="Regulatory country or territory" value={draft.country_code} onChange={value => set('country_code', value)} disabled={locked} />
    <ChoiceMenu showLabel label="Institution type" value={draft.institution_kind} options={options(['school', 'college', 'coaching', 'hybrid'])} onChange={value => set('institution_kind', value as RegulatoryProfile['institution_kind'])} disabled={locked} />
    <ChoiceMenu showLabel label="Management" value={draft.management_kind} options={options(['government', 'government_aided', 'private_unaided', 'trust_society', 'corporate', 'other'])} onChange={value => set('management_kind', value as RegulatoryProfile['management_kind'])} disabled={locked} />
    {(['state_code', 'district', 'recognition_reference', 'affiliation_reference'] as const).map(key => <Field key={key} label={label(key)} placeholder={profileFieldExamples[key]} value={draft[key]} onChangeText={value => set(key, key.endsWith('_code') ? value.toUpperCase() : value)} maxLength={key === 'state_code' ? 12 : key === 'district' ? 120 : 180} editable={!locked} />)}
    <ChoiceMenu showLabel label="Delivery mode" value={draft.delivery_mode} options={options(['in_person', 'online', 'hybrid'])} onChange={value => set('delivery_mode', value as RegulatoryProfile['delivery_mode'])} disabled={locked} />
    <Field label="Education levels, separated by commas" placeholder="e.g. primary, secondary" value={education} onChangeText={setEducation} editable={!locked} />
    <Field label="Board, regulator or university codes, separated by commas" placeholder="e.g. CBSE" value={regulators} onChangeText={setRegulators} editable={!locked} />
    <ChoiceMenu showLabel label="Staff count" value={draft.staff_count_band} options={staffBands} onChange={value => set('staff_count_band', value as RegulatoryProfile['staff_count_band'])} disabled={locked} />
    <View style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }}>Learners & services</Text><View style={{ backgroundColor: colors.surfaceSoft, borderRadius: 16, paddingHorizontal: 16 }}>{(['minors_enrolled', 'residential', 'transport_provided'] as const).map(key => <View key={key} style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><Text style={{ color: colors.ink, fontSize: 15, flex: 1 }}>{label(key)}</Text><Switch accessibilityLabel={label(key)} value={draft[key]} onValueChange={value => set(key, value)} disabled={locked} /></View>)}</View></View>
    <TemporalField label="Profile reviewed on" mode="date" value={draft.reviewed_on ?? ''} onChange={value => set('reviewed_on', value || null)} disabled={locked} />{draft.reviewed_on ? <ControlButton title="Remove profile review date" disabled={locked} onPress={() => set('reviewed_on', null)} /> : null}
    <Field label="Profile review note" placeholder="e.g. Updated the district and board details." value={draft.review_note} onChangeText={value => set('review_note', value)} maxLength={1000} multiline editable={!locked} />
    {missing ? <Notice message={missing} /> : null}
    <Button title="Review and save profile" disabled={locked || !!missing || !changed} onPress={() => Alert.alert('Save this reviewed profile?', 'Policy applicability will be recalculated using these institution facts.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Save profile', onPress: () => { void writer.run({ operation: 'regulatoryProfile', resource: draft.school_id, method: 'PATCH', body: {
      institution_kind: draft.institution_kind, country_code: draft.country_code, state_code: draft.state_code.trim(), district: draft.district.trim(),
      management_kind: draft.management_kind, delivery_mode: draft.delivery_mode, education_levels: levels, regulator_codes: codes,
      capability_packs: source.capability_packs, recognition_reference: draft.recognition_reference.trim(), affiliation_reference: draft.affiliation_reference.trim(),
      residential: draft.residential, transport_provided: draft.transport_provided, minors_enrolled: draft.minors_enrolled, staff_count_band: draft.staff_count_band,
      reviewed_on: draft.reviewed_on, review_note: draft.review_note.trim(), expected_revision: source.revision,
    } }).then(result => { if (result) { setSaved(true); onSaved(); } }); } }])} />
  </Section>;
}
