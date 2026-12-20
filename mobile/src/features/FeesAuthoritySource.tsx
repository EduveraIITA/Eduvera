import { useState } from 'react';
import type { FeeAuthoritySourceDocument, FeeAuthoritySourceWorkspace } from '../../../packages/contracts/src/wire/features/office/feeAuthorityApi';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, Loading, Notice, Section } from '../ui/components';
import { ChoiceMenu, Facts } from '../ui/DomainControls';
import { EventToggle } from './EventFields';
import type { FeesWriter } from './FeesCommand';
import { feesDay, feesMoney, feesUuid } from './FeesCommandPolicy';

export function FeesAuthoritySource({ schoolId, writer }: { schoolId: string; writer: FeesWriter }) {
  const session = useSession();
  const allowed = session.memberships.some(item => item.school_id === schoolId && item.role === 'admin' && item.access_scope !== 'assigned_work');
  const [open, setOpen] = useState(false);
  const query = useApi<FeeAuthoritySourceWorkspace>(open && allowed ? `/api/v1/schools/${encodeURIComponent(schoolId)}/governance/fee-authority/source/` : null);
  if (!allowed) return null;
  return <>
    <Button kind="secondary" title={open ? 'Close delegation setup' : 'Record an existing Finance delegation'} disabled={writer.busy} onPress={() => setOpen(!open)} />
    {open ? query.isPending ? <Loading /> : query.isError || !query.data || query.data.school_id !== schoolId ? <Empty title="Delegation could not load" message={query.error?.message} onRetry={() => void query.refetch()} /> :
      <AuthorityDocument key={`${query.data.state}:${query.data.draft?.expected.mandate.revision ?? 0}`} data={query.data} writer={writer} schoolId={schoolId} paused={query.isRefetching} /> : null}
  </>;
}

function AuthorityDocument({ data, writer, schoolId, paused }: { data: FeeAuthoritySourceWorkspace; writer: FeesWriter; schoolId: string; paused: boolean }) {
  const [editing, setEditing] = useState(data.state === 'not_configured');
  const [holder, setHolder] = useState(data.draft?.holder_user_id ?? '');
  const [document, setDocument] = useState<FeeAuthoritySourceDocument>(data.draft?.document ?? { issuer: '', title: '', reference: '', provision: '', effective_from: data.today, effective_until: null, max_amount_inr: null });
  const [limit, setLimit] = useState(document.max_amount_inr === null ? '' : String(document.max_amount_inr));
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const locked = writer.locked || paused;
  const initial = data.draft?.document;
  useScreenExitGuard({ dirty: !writer.pending && (confirmed || !!note || editing && (!!initial ? JSON.stringify(document) !== JSON.stringify(initial) || holder !== data.draft?.holder_user_id || limit !== String(initial.max_amount_inr ?? '') : !!(document.issuer || document.title || document.reference || document.provision || holder || limit))), blocked: writer.busy, title: 'Leave delegation setup?', message: 'Unsaved document details will be lost.' });
  if (!['not_configured', 'draft'].includes(data.state)) return <Notice message={data.reason ?? 'Review the existing authority arrangement.'} />;
  const selected = data.candidates.find(item => item.user_id === holder);
  const amount = limit.trim() === '' ? null : Number(limit);
  const valid = !!selected && feesUuid(selected.person_id) && confirmed && document.issuer.trim().length >= 3 && document.title.trim().length >= 3 && document.reference.trim().length >= 3 && document.provision.trim().length >= 8
    && feesDay(document.effective_from) && document.effective_from <= data.today && (document.effective_until === null || feesDay(document.effective_until) && document.effective_until >= data.today)
    && (amount === null || feesMoney(amount) && amount >= 1 && amount <= 100000000);
  const update = (field: keyof FeeAuthoritySourceDocument, value: string | null) => { setDocument(previous => ({ ...previous, [field]: value })); setConfirmed(false); };
  const draft = data.draft;
  return <Section title="Finance delegation">
    {editing && data.can_prepare ? <>
      <Notice message="Use the institution's existing signed delegation or governing decision. Another administrator must review the original document before the named holder can adopt payment-plan authority. Use an institution-wide delegation with only date and amount limits that this workflow can enforce." />
      <ChoiceMenu label="Named Finance holder" value={holder} options={[{ value: '', label: 'Choose the named holder' }, ...data.candidates.map(item => ({ value: item.user_id, label: item.name }))]} onChange={value => { setHolder(value); setConfirmed(false); }} disabled={locked} />
      <Field label="Issuing body" value={document.issuer} onChangeText={value => update('issuer', value)} placeholder="e.g. Governing Council" maxLength={180} editable={!locked} />
      <Field label="Document title" value={document.title} onChangeText={value => update('title', value)} placeholder="e.g. Finance delegation resolution" maxLength={180} editable={!locked} />
      <Field label="Document reference" value={document.reference} onChangeText={value => update('reference', value)} placeholder="e.g. Resolution 08/2026, section 3" maxLength={240} editable={!locked} />
      <Field label="Applicable provision" value={document.provision} onChangeText={value => update('provision', value)} placeholder="Record the actual payment-plan approval power" maxLength={240} multiline editable={!locked} />
      <Field label="Effective from" value={document.effective_from} onChangeText={value => update('effective_from', value)} placeholder="YYYY-MM-DD" editable={!locked} />
      <Field label="Effective until (optional)" value={document.effective_until ?? ''} onChangeText={value => update('effective_until', value || null)} placeholder="YYYY-MM-DD" editable={!locked} />
      <Field label="Maximum amount (INR), if specified" value={limit} onChangeText={value => { setLimit(value); setConfirmed(false); }} placeholder="e.g. 50000" keyboardType="number-pad" editable={!locked} />
      <EventToggle label="I recorded the existing institution-wide delegation accurately, including its dates and amount limit." value={confirmed} disabled={locked} onChange={setConfirmed} />
      <Button title="Record for independent review" disabled={locked || !valid} onPress={() => Alert.alert('Record this delegation?', `${selected?.name}\n${document.title}\n${document.reference}\n${amount === null ? 'No recorded amount limit' : `Up to INR ${amount}`}`, [{ text: 'Keep editing', style: 'cancel' }, { text: 'Record document', onPress: () => { void writer.run({ kind: 'authoritySourceDraft', sourceId: draft?.expected.mandate.id ?? schoolId, body: { expected: draft?.expected ?? null, holder_user_id: selected!.user_id, holder_person_id: selected!.person_id, document: { ...document, max_amount_inr: amount }, confirmed: true } }).then(result => { if (result) { setEditing(false); setConfirmed(false); } }); } }])} />
    </> : draft ? <>
      <Facts items={[{ label: 'Finance holder', value: draft.holder_name }, { label: 'Issuer', value: draft.document.issuer }, { label: 'Document', value: draft.document.title }, { label: 'Reference', value: draft.document.reference }, { label: 'Provision', value: draft.document.provision }, { label: 'Dates', value: `${draft.document.effective_from} – ${draft.document.effective_until ?? 'No fixed end'}` }, { label: 'Amount limit', value: draft.document.max_amount_inr === null ? 'No recorded limit' : `INR ${draft.document.max_amount_inr}` }]} />
      {data.can_review ? <>
        <Notice message="Review the original document and verify the authority, named holder, dates and amount limit before confirming." />
        <Field label="Review note" placeholder="Record how you verified the original document" value={note} onChangeText={setNote} maxLength={500} multiline editable={!locked} />
        <EventToggle label="I independently verified the original document and confirm its institution-wide authority has only the recorded date and amount limits." value={confirmed} disabled={locked} onChange={setConfirmed} />
        <Button title="Verify Finance delegation" disabled={locked || !confirmed || note.trim().length < 8} onPress={() => Alert.alert('Verify this exact delegation?', `${draft.document.reference}\n${draft.holder_name}\n${note.trim()}`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Verify document', onPress: () => { void writer.run({ kind: 'authoritySourceReview', sourceId: draft.expected.mandate.id, body: { expected: draft.expected, review_note: note.trim(), confirmed: true } }).then(result => { if (result) { setConfirmed(false); setNote(''); } }); } }])} />
      </> : <Notice message="A different institution administrator who is not the named Finance holder must review this document." />}
      {data.can_prepare ? <Button kind="secondary" title="Edit recorded details" disabled={locked} onPress={() => { setEditing(true); setConfirmed(false); }} /> : null}
    </> : null}
  </Section>;
}
