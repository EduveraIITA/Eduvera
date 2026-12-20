import { useState } from 'react';
import * as Crypto from 'expo-crypto';
import type { StaffLeaveAuthorityDocument, StaffLeaveAuthorityWorkspace } from '../../../packages/contracts/src/wire/features/staff-operations/api';
import { useApi } from '../lib/query';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, Notice, Row } from '../ui/components';
import { ChoiceMenu, ControlButton, Facts } from '../ui/DomainControls';
import { useScreenExitGuard } from '../ui/BackNavigation';
import type { useStaffCommands } from './StaffCommands';

type Props = { base: string; commands: ReturnType<typeof useStaffCommands> };

export function StaffLeaveAuthoritySetup({ base, commands }: Props) {
  const [open, setOpen] = useState(true);
  const query = useApi<StaffLeaveAuthorityWorkspace>(open ? `${base}/leave-authority/` : null);
  return <>
    <ControlButton title={open ? 'Close authority setup' : 'Set up leave approval'} disabled={commands.busy} onPress={() => setOpen(value => !value)} />
    {open ? query.isPending ? <Notice message="Loading leave authority…" /> : query.isError || !query.data
      ? <Empty title="Leave authority could not load" message={query.error?.message} onRetry={() => void query.refetch()} />
      : <AuthorityForm key={`${query.data.state}:${query.data.draft?.expected.rule.revision ?? 0}`} data={query.data}
          base={base} commands={commands} paused={query.isRefetching} refresh={query.refetch} /> : null}
  </>;
}

function AuthorityForm({ data, base, commands, paused, refresh }: Props & { data: StaffLeaveAuthorityWorkspace; paused: boolean; refresh(): Promise<unknown> }) {
  const [editing, setEditing] = useState(data.state === 'not_configured');
  const initialApprover = data.draft?.staff_profile_id ?? (data.candidates.length === 1 ? data.candidates[0]!.staff_profile_id : '');
  const [approver, setApprover] = useState(initialApprover);
  const [document, setDocument] = useState<StaffLeaveAuthorityDocument>(data.draft?.document ?? {
    issuer: '', title: '', reference: '', provision: '', effective_from: data.today, effective_until: null,
  });
  const [note, setNote] = useState('');
  const locked = paused || commands.blocked;
  const dirty = editing ? approver !== initialApprover || JSON.stringify(document) !== JSON.stringify(data.draft?.document ?? {
    issuer: '', title: '', reference: '', provision: '', effective_from: data.today, effective_until: null,
  }) : !!note;
  useScreenExitGuard({ dirty: dirty && !commands.pending, blocked: commands.busy, title: 'Leave authority setup?', message: 'Unsaved document details will be lost.' });
  const selected = data.candidates.find(candidate => candidate.staff_profile_id === approver);
  const docReady = !!selected && document.issuer.trim().length >= 3 && document.title.trim().length >= 3 &&
    document.reference.trim().length >= 3 && document.provision.trim().length >= 8 &&
    /^\d{4}-\d{2}-\d{2}$/.test(document.effective_from) && document.effective_from <= data.today &&
    (!document.effective_until || /^\d{4}-\d{2}-\d{2}$/.test(document.effective_until) && document.effective_until >= data.today);
  const field = (key: keyof StaffLeaveAuthorityDocument, label: string, placeholder: string, maxLength: number) =>
    <Field label={label} placeholder={placeholder} maxLength={maxLength} value={document[key] ?? ''} editable={!locked}
      onChangeText={value => setDocument(previous => ({ ...previous, [key]: key === 'effective_until' ? value || null : value }))} />;
  if (data.state === 'confirmed') return <Row title={data.reviewer?.name ?? 'Current leave approver'} detail={data.reason ?? 'Staff leave delegation confirmed.'} status="Confirmed" statusTone="positive" />;
  if (data.state === 'unavailable') return <Notice tone="warning" message={data.reason ?? 'Review the existing governance records.'} />;
  if (editing && data.can_prepare) return <>
    <Notice message="Choose the leave approver and enter the institution’s existing delegation document. Another administrator confirms the delegation." />
    <ChoiceMenu showLabel label="Leave approver" value={approver} options={[{ value: '', label: 'Choose staff member' }, ...data.candidates.map(candidate => ({
      value: candidate.staff_profile_id, label: candidate.name + (candidate.designation ? ` · ${candidate.designation}` : ''),
    }))]} onChange={setApprover} disabled={locked} />
    {!data.candidates.length ? <Notice tone="warning" message="Add or activate staff with an institution account before choosing an approver." /> : null}
    {field('issuer', 'Issued by', 'e.g. Institution management', 180)}
    {field('title', 'Document title', 'e.g. Staff leave delegation', 180)}
    {field('reference', 'Document reference', 'e.g. HR resolution 12/2026', 240)}
    {field('provision', 'Delegated authority', 'e.g. Clause 4: approve staff leave under the leave policy', 240)}
    {field('effective_from', 'Effective from', 'YYYY-MM-DD', 10)}
    {field('effective_until', 'Effective until (optional)', 'YYYY-MM-DD', 10)}
    <Button title="Send for document review" disabled={locked || !docReady} onPress={() => Alert.alert('Record this staff leave delegation?', `${selected?.name} · ${document.reference}\nConfirm you have the institution's approved internal delegation document.`, [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Record delegation', onPress: () => void commands.run({ operation: 'authorityDraft', path: `${base}/leave-authority/draft/`,
        label: 'Staff leave delegation', body: { command_id: Crypto.randomUUID(), expected: data.draft?.expected ?? null, staff_profile_id: approver, document, confirmed: true } }).then(async saved => {
          if (saved) { setEditing(false); await refresh(); }
        }) },
    ])} />
    {data.draft ? <Button kind="secondary" title="Cancel editing" disabled={commands.busy} onPress={() => { setEditing(false); setApprover(data.draft!.staff_profile_id); setDocument(data.draft!.document); }} /> : null}
  </>;
  if (!data.draft) return null;
  const recorded = data.draft;
  return <>
    {data.reason ? <Notice tone="warning" message={data.reason} /> : null}
    <Row title={recorded.approver_name} detail={`Proposed by ${recorded.proposer_name}`} status="Awaiting review" />
    <Facts items={[
      { label: 'Document', value: recorded.document.title },
      { label: 'Issuer', value: recorded.document.issuer },
      { label: 'Reference', value: recorded.document.reference },
      { label: 'Delegation', value: recorded.document.provision },
      { label: 'Effective', value: `${recorded.document.effective_from} – ${recorded.document.effective_until ?? 'Open ended'}` },
    ]} />
    {data.can_review ? <>
      <Notice message="Check the original approved document, the named approver and its effective dates before confirming." />
      <Field label="Review note" placeholder="e.g. Original signed resolution checked; delegation and dates match." value={note} onChangeText={setNote} maxLength={500} multiline editable={!locked} />
      <Button title="Review and confirm delegation" disabled={locked || note.trim().length < 8} onPress={() => Alert.alert('Confirm this delegation?', `I reviewed the original internal authority document and confirm that ${recorded.approver_name} may decide staff leave under the stated terms.`, [
        { text: 'Keep reviewing', style: 'cancel' }, { text: 'Confirm delegation', onPress: () => void commands.run({ operation: 'authorityConfirm', path: `${base}/leave-authority/confirm/`,
          label: 'Staff leave delegation review', body: { command_id: Crypto.randomUUID(), expected: recorded.expected, review_note: note.trim(), confirmed: true } }).then(async saved => {
            if (saved) { setNote(''); await refresh(); }
          }) },
      ])} />
    </> : <Notice message="A different institution administrator, who is not the named approver, must review this document." />}
    {data.can_prepare ? <ControlButton title="Edit pending delegation" disabled={locked} onPress={() => setEditing(true)} /> : null}
  </>;
}
