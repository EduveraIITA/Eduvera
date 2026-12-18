import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { useEffect, useState } from 'react';
import type { ApprovedCoverOfferPolicy, CoverOfferPolicyFields, CoverOfferPolicyReceipt, CoverOfferPolicyWorkspace } from '../../../packages/contracts/src/wire/features/staff-operations/coverOfferPolicy';
import { useApi } from '../lib/query';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { ChoiceMenu, ControlButton, Disclosure, LabeledSwitch } from '../ui/DomainControls';
import { Button, Empty, Field, Loading, Notice, SearchField, Section } from '../ui/components';
import type { SetupWriter } from './SetupCommand';
import { boundedInteger } from './InstitutionRulesPolicy';
import { workspaceDateLabel } from '../lib/workspace-labels';

type Draft = Omit<CoverOfferPolicyFields, 'response_due_minutes' | 'expires_after_minutes'> & { due: string; expiry: string };
const draftOf = (policy: ApprovedCoverOfferPolicy | null): Draft => ({ enabled: policy?.enabled ?? false, recipients: policy?.recipients ?? [],
  candidate_strategy: policy?.candidate_strategy ?? 'least_recently_accepted', staff_kind: policy?.staff_kind ?? 'teaching', department_scope: policy?.department_scope ?? 'institution',
  due: String(policy?.response_due_minutes ?? 60), expiry: String(policy?.expires_after_minutes ?? 120), approval_note: '' });
const recipientKey = (person: { person_id: string; user_id: string }) => `${person.person_id}:${person.user_id}`;

export function CoverOfferRules({ schoolId, writer }: { schoolId: string; writer: SetupWriter }) {
  const query = useApi<CoverOfferPolicyWorkspace>(`/api/v1/schools/${encodeURIComponent(schoolId)}/staff/cover-offer-policy/`);
  return <Section title="Automatic cover offers">{!query.data && query.isPending ? <Loading /> : !canRetainScopedRead(query.data, query.error) || !query.data || query.data.school_id !== schoolId
    ? <Empty title="Cover offer rules could not load" message={query.error?.message} onRetry={() => void query.refetch()} />
    : <CoverOfferRulesEditor schoolId={schoolId} current={query.data} writer={{ ...writer, locked: writer.locked || query.isError }} />}</Section>;
}

function CoverOfferRulesEditor({ schoolId, current, writer }: { schoolId: string; current: CoverOfferPolicyWorkspace; writer: SetupWriter }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const [basis, setBasis] = useState(current), [draft, setDraft] = useState(() => draftOf(current.policy));
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [savedRevision, setSavedRevision] = useState<number | null>(null);
  const currentRevision = current.policy?.revision ?? 0, basisRevision = basis.policy?.revision ?? 0;
  const changedPolicy = currentRevision !== basisRevision, changedOffers = current.open_offers.token !== basis.open_offers.token;
  const stale = changedPolicy || changedOffers, locked = writer.locked || stale;
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(basis.policy));
  const needsApproval = draft.enabled || !!basis.policy?.enabled || !!basis.legacy_route;
  useScreenExitGuard({ dirty: dirty && !writer.pending, message: 'Discard unsaved automatic cover rules?' });
  useEffect(() => {
    if (savedRevision !== null && currentRevision >= savedRevision) {
      setBasis(current); setDraft(draftOf(current.policy)); setSavedRevision(null);
    }
  }, [current, currentRevision, savedRevision]);
  const eligible = current.eligible_recipients.filter(person => draft.staff_kind === 'any' || person.staff_kind === 'teaching');
  const selected = new Set(draft.recipients.map(recipientKey)), available = new Set(eligible.map(recipientKey));
  const missing = draft.recipients.filter(person => !available.has(recipientKey(person)));
  const filtered = eligible.filter(person => `${person.name} ${person.designation} ${person.department}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const activePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 10)));
  const valid = /^\d+$/.test(draft.due) && /^\d+$/.test(draft.expiry) && boundedInteger(Number(draft.due), 1, 10080) && boundedInteger(Number(draft.expiry), Number(draft.due), 43200)
    && draft.approval_note.trim().length >= 5 && (draft.enabled ? draft.recipients.length > 0 && !missing.length : !draft.recipients.length);
  const update = (changes: Partial<Draft>) => setDraft(value => ({ ...value, ...changes }));
  const reset = () => { setBasis(current); setDraft(draftOf(current.policy)); setSearch(''); setPage(1); };
  const submit = () => {
    if (!valid || locked) return;
    const body = {
      enabled: draft.enabled, recipients: draft.recipients, candidate_strategy: draft.candidate_strategy, staff_kind: draft.staff_kind,
      department_scope: draft.department_scope, response_due_minutes: Number(draft.due), expires_after_minutes: Number(draft.expiry),
      approval_note: draft.approval_note.trim(), expected_revision: basisRevision, expected_open_offer_token: basis.open_offers.token,
    } satisfies CoverOfferPolicyFields & { expected_revision: number; expected_open_offer_token: string };
    const names = eligible.filter(person => selected.has(recipientKey(person))).map(person => person.name);
    const lines = [draft.enabled ? `Enable for ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.` : 'Disable automatic offers.',
      ...(draft.enabled ? [`${draft.department_scope === 'institution' ? 'Any department' : 'Same department'} · ${draft.candidate_strategy === 'least_recently_accepted' ? 'Least recently accepted cover' : 'Staff code order'}`, `Reply within ${draft.due} minutes; expires after ${draft.expiry} minutes.`] : []),
      ...(basis.open_offers.count ? [`${basis.open_offers.count} outstanding ${basis.open_offers.count === 1 ? 'offer returns' : 'offers return'} to manual review.`] : []), body.approval_note];
    Alert.alert('Approve these cover rules?', lines.join('\n'), [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Approve cover rules', onPress: () => {
      void writer.run({ operation: 'coverOfferPolicy', resource: schoolId, method: 'POST', body, proof: { openOfferCount: basis.open_offers.count } }).then(result => {
        if (result) setSavedRevision((result as CoverOfferPolicyReceipt).policy.revision);
      });
    } }]);
  };
  return <>
    <Notice message={current.policy ? `${current.policy.enabled ? 'Enabled' : 'Disabled'} · Approved ${workspaceDateLabel(current.policy.approved_at, { locale })}` : current.legacy_route ? 'An earlier cover rule is present. Review a new rule to replace or disable it.' : 'Automatic offers have not been configured. You can still assign cover manually.'} />
    <LabeledSwitch label="Offer cover automatically after approved leave" value={draft.enabled} disabled={locked} onChange={enabled => update({ enabled, ...(!enabled ? { recipients: [] } : {}) })} />
    {draft.enabled ? <>
      <ChoiceMenu showLabel label="Eligible staff type" value={draft.staff_kind} options={[{ value: 'teaching', label: 'Teaching staff' }, { value: 'any', label: 'All active staff' }]} disabled={locked} onChange={value => update({ staff_kind: value as Draft['staff_kind'] })} />
      <ChoiceMenu showLabel label="Department" value={draft.department_scope} options={[{ value: 'institution', label: 'Any department' }, { value: 'same_as_absent', label: 'Same department' }]} disabled={locked} onChange={value => update({ department_scope: value as Draft['department_scope'] })} />
      <ChoiceMenu showLabel label="Offer order" value={draft.candidate_strategy} options={[{ value: 'least_recently_accepted', label: 'Least recently accepted cover' }, { value: 'staff_code_ascending', label: 'Staff code order' }]} disabled={locked} onChange={value => update({ candidate_strategy: value as Draft['candidate_strategy'] })} wrapSelectedLabel />
      <Disclosure title={`Approved staff · ${draft.recipients.length} selected`} defaultOpen={!current.policy?.enabled}>
        <SearchField label="Find eligible staff" value={search} onChangeText={value => { setSearch(value); setPage(1); }} placeholder="Name or department" disabled={locked} />
        {filtered.slice((activePage - 1) * 10, activePage * 10).map(person => <LabeledSwitch key={recipientKey(person)} label={`${person.name}${person.designation ? ` · ${person.designation}` : ''}`} value={selected.has(recipientKey(person))} disabled={locked} onChange={checked => {
          const reference = { person_id: person.person_id, user_id: person.user_id };
          update({ recipients: checked ? [...draft.recipients, reference] : draft.recipients.filter(item => recipientKey(item) !== recipientKey(reference)) });
        }} />)}
        {!filtered.length ? <Empty title="No eligible staff match" message="Staff must have an active profile and linked account." /> : null}
        {filtered.length > 10 ? <><ControlButton title="Previous staff" disabled={activePage === 1} onPress={() => setPage(activePage - 1)} /><ControlButton title="More staff" disabled={activePage * 10 >= filtered.length} onPress={() => setPage(activePage + 1)} /></> : null}
      </Disclosure>
      {missing.length ? <><Notice tone="warning" message={`${missing.length} selected staff are no longer eligible under these rules.`} /><ControlButton title="Remove unavailable selections" disabled={locked} onPress={() => update({ recipients: draft.recipients.filter(person => available.has(recipientKey(person))) })} /></> : null}
      <Field label="Reply within (minutes)" placeholder="e.g. 60" value={draft.due} keyboardType="number-pad" editable={!locked} onChangeText={due => update({ due })} />
      <Field label="Offer expires after (minutes)" placeholder="e.g. 120" value={draft.expiry} keyboardType="number-pad" editable={!locked} onChangeText={expiry => update({ expiry })} />
      <Notice message="Only available, authorized staff receive one offer. A missed deadline alerts the office; expiry returns the duty to manual review." />
    </> : null}
    {basis.open_offers.count > 0 ? <Notice tone="warning" message={`Approving a rule change returns ${basis.open_offers.count} outstanding configured ${basis.open_offers.count === 1 ? 'offer' : 'offers'} to manual review.`} /> : null}
    {needsApproval ? <Field label="Approval reason" placeholder="e.g. Share cover fairly across teaching staff" value={draft.approval_note} onChangeText={approval_note => update({ approval_note })} editable={!locked} multiline maxLength={1000} /> : null}
    {stale ? <><Notice tone="warning" message={changedPolicy ? 'The approved rule changed. Review the current configuration.' : 'Outstanding cover offers changed. Review the updated number before saving.'} /><ControlButton title={changedPolicy ? 'Load current cover rules' : 'Review current outstanding offers'} disabled={writer.locked} onPress={() => changedPolicy ? Alert.alert('Load the current rule?', 'Unsaved edits will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Load current', onPress: reset }]) : setBasis(current)} /></> : null}
    {needsApproval ? <Button title="Review cover rules" disabled={locked || !dirty || !valid} onPress={submit} /> : null}
  </>;
}
