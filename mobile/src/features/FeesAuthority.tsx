import { useState } from 'react';
import type { FeeAuthorityWorkspace } from '../../../packages/contracts/src/wire/features/office/feeAuthorityApi';
import { useApi } from '../lib/query';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { Button, Empty, Loading, Notice, Row, Section } from '../ui/components';
import { ChoiceMenu, Disclosure } from '../ui/DomainControls';
import { EventToggle, eventMoney } from './EventFields';
import type { FeesWriter } from './FeesCommand';
import { FeesAuthoritySource } from './FeesAuthoritySource';
import { feesUuid } from './FeesCommandPolicy';
export function FeesAuthoritySetup({ schoolId, writer }: { schoolId: string; writer: FeesWriter }) {
  const query = useApi<FeeAuthorityWorkspace>(`/api/v1/schools/${encodeURIComponent(schoolId)}/governance/fee-authority/`), [selected, setSelected] = useState(''), [attested, setAttested] = useState(false), candidate = query.data?.candidates.find(item => item.mandate_id === selected) ?? (!selected ? query.data?.candidates[0] : undefined);
  const valid = !query.isError && query.data?.school_id === schoolId && Array.isArray(query.data.candidates) && query.data.candidates.every(item => feesUuid(item.mandate_id) && item.can_confirm === true && Array.isArray(item.sources));
  useScreenExitGuard({ dirty: attested && !writer.pending, blocked: writer.busy, title: 'Leave Finance authority confirmation?', message: 'Your unsent confirmation will be cleared.' });
  return <Section title="Payment-plan approval authority">{query.isPending ? <Loading /> : !valid ? <Empty title="Finance authority could not load" message={query.error?.message} onRetry={() => { void query.refetch(); }} /> : query.data!.route.state === 'ready' ? <Notice message={`${query.data!.route.reviewer?.name ?? 'The current Finance reviewer'} handles payment-plan decisions.`} /> : <>
    <Notice message="Confirm an existing authority you already hold. This records its adoption for payment-plan approval; it does not create new authority or grant access." />
    {candidate ? <><ChoiceMenu label="Existing Finance mandate" value={candidate.mandate_id} options={query.data!.candidates.map(item => ({ value: item.mandate_id, label: item.title }))} disabled={writer.locked} onChange={value => { setSelected(value); setAttested(false); }} /><Row title={candidate.holder_name} detail={`${candidate.office_title}\n${candidate.title}${candidate.max_amount_paise !== null ? ` · Up to ${eventMoney(candidate.max_amount_paise)}` : ''}`} /><Disclosure title="Verified source and effective dates">{candidate.sources.map(source => <Row key={source.id} title={source.title} detail={`${source.reference}${source.provision ? ` · ${source.provision}` : ''}\n${source.effective_from} to ${source.effective_until ?? 'no fixed end'}`} status={source.verification_state.replaceAll('_', ' ')} />)}</Disclosure><EventToggle label="I reviewed this current mandate, source evidence and approval limit" value={attested} disabled={writer.locked} onChange={setAttested} /><Button title="Confirm existing authority" disabled={writer.locked || !attested} onPress={() => {
      if (!attested || writer.locked) return;
      void writer.run({ kind: 'authority', sourceId: candidate.mandate_id, body: { mandate_id: candidate.mandate_id, expected: candidate.expected, attestation: true } }).then(saved => { if (saved) setAttested(false); });
    }} /></> : <>{query.data!.other_holders.map((item, index) => <Row key={`${item.name}:${index}`} title={item.name} detail={item.office_title} />)}{query.data!.reasons.map(reason => <Notice key={reason} tone="warning" message={reason} />)}<Notice message={query.data!.route.reason ?? 'A current Finance mandate holder must review the campus authority source before adopting payment-plan approval.'} />{!query.data!.other_holders.length ? <FeesAuthoritySource schoolId={schoolId} writer={writer} /> : null}</>}
  </>}</Section>;
}
