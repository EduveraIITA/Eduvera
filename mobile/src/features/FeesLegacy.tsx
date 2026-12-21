import { useState } from 'react';
import * as Crypto from 'expo-crypto';
import { useApi } from '../lib/query';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, Loading, Notice, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { EventDateField, EventToggle, eventMoney } from './EventFields';
import { feesAmount, feesDay, feesUuid } from './FeesCommandPolicy';
import type { FeesWriter } from './FeesCommand';
import type { Invoice } from './FeesScreen';
import { SetupCommandStatus, useSetupCommand } from './SetupCommand';
type Student = { id: string; admission_number: string; first_name: string; last_name: string };
export function FeesStudentInvoice({ schoolId, today, writer, onIssued }: { schoolId: string; today: string; writer: FeesWriter; onIssued(invoiceId: string): void }) {
  const [search, setSearch] = useState(''), [cursor, setCursor] = useState(''), [student, setStudent] = useState<Student | null>(null), [amount, setAmount] = useState(''), [reference, setReference] = useState(''), [description, setDescription] = useState(''), [due, setDue] = useState(today), [error, setError] = useState(''), [intentId] = useState(Crypto.randomUUID()), query = useApi<{ results: Student[]; next_cursor: string | null }>(`/api/v1/schools/${encodeURIComponent(schoolId)}/fees/students/?${new URLSearchParams({ search, ...(cursor ? { cursor } : {}) })}`);
  useScreenExitGuard({ dirty: !writer.pending && (!!student || !!amount || !!reference || !!description), blocked: writer.busy, title: 'Leave unsent learner charge?', message: 'Unsaved charge details will be lost.' });
  const valid = !query.isError && query.data && Array.isArray(query.data.results) && query.data.results.every(item => feesUuid(item.id) && typeof item.first_name === 'string' && typeof item.last_name === 'string');
  function review() { setError(''); try { const paise = feesAmount(amount); if (!student || !reference.trim() || !description.trim() || !feesDay(due)) throw new Error('Choose the exact learner and enter the charge, reference and due date.'); Alert.alert('Post this learner charge?', `${student.first_name} ${student.last_name} · ${student.admission_number}\n${description.trim()} · ${eventMoney(paise)}\n${reference.trim()} · Due ${due}\nNo payment is recorded.`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Post charge', onPress: () => { void writer.run({ kind: 'invoice', sourceId: intentId, studentId: student.id, body: { student_id: student.id, reference: reference.trim(), description: description.trim(), amount_paise: paise, due_on: due } }).then(saved => { if (saved) onIssued((saved as { id: string }).id); }); } }]); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review this charge before posting.'); } }
  return <Section title="Post learner invoice"><SearchField label="Find a learner" placeholder="Name or admission number" value={search} disabled={writer.locked} onChangeText={value => { setSearch(value); setCursor(''); }} />{student ? <Row title={`${student.first_name} ${student.last_name}`} detail={student.admission_number} status="Selected learner" /> : null}{query.isPending ? <Loading /> : !valid ? <Empty title="Learners could not load" message={query.error?.message} onRetry={() => { void query.refetch(); }} /> : <><ChoiceMenu label="Learner" value={student?.id ?? ''} options={[...(student && !query.data!.results.some(item => item.id === student.id) ? [{ value: student.id, label: `${student.first_name} ${student.last_name} · ${student.admission_number}` }] : []), ...query.data!.results.map(item => ({ value: item.id, label: `${item.first_name} ${item.last_name} · ${item.admission_number}` }))]} disabled={writer.locked} onChange={value => { const item = query.data!.results.find(item => item.id === value); if (item) setStudent(item); }} />{cursor ? <ControlButton title="First learners" onPress={() => setCursor('')} /> : null}{query.data!.next_cursor ? <ControlButton title="More learners" onPress={() => setCursor(query.data!.next_cursor!)} /> : null}</>}<Field label="Charge purpose" value={description} maxLength={200} editable={!writer.locked} onChangeText={setDescription} /><Field label="Amount (INR)" value={amount} keyboardType="decimal-pad" editable={!writer.locked} onChangeText={setAmount} /><Field label="Reference" value={reference} maxLength={80} editable={!writer.locked} onChangeText={setReference} /><EventDateField label="Invoice due date" dateOnly value={due || null} now={`${today}T12:00:00`} disabled={writer.locked} onChange={setDue} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Review learner charge" disabled={writer.locked || !student || !amount || !reference.trim() || !description.trim()} onPress={review} /></Section>;
}
export function FeesManualReceipt({ schoolId, invoice, href, disabled, onRecorded }: { schoolId: string; invoice: Invoice; href:string; disabled:boolean; onRecorded():void }) {
  const writer=useSetupCommand(schoolId,href);
  const [amount, setAmount] = useState(''), [method, setMethod] = useState('bank_transfer'), [reference, setReference] = useState(''), [verified, setVerified] = useState(false), [error, setError] = useState('');
  const locked=disabled||writer.locked;
  useScreenExitGuard({ dirty: !writer.pending && (!!amount || !!reference || verified), blocked: writer.busy, title: 'Leave manual receipt?', message: 'Unsent receipt evidence will be lost.' });
  if (!invoice.can_correct || invoice.balance_paise <= 0 || invoice.charge_state === 'cancelled') return null;
  function review() {
    setError('');
    try {
      const paise=feesAmount(amount);
      if(!verified||paise>invoice.balance_paise||reference.trim().length<3)throw new Error('Verify funds received, enter their reference and keep the amount within the balance.');
      Alert.alert('Record received payment?',`${invoice.beneficiary?.name??invoice.reference}\n${eventMoney(paise)} · ${method.replaceAll('_',' ')}\nReference ${reference.trim()}`,[{text:'Keep reviewing',style:'cancel'},{text:'Record receipt',onPress:()=>{
        void writer.run({operation:'feeCounterPayment',resource:invoice.id,method:'POST',body:{command_id:Crypto.randomUUID(),payment_id:Crypto.randomUUID(),amount_paise:paise,method,reference:reference.trim(),funds_received:true}}).then(saved=>{
          if(saved){setAmount('');setReference('');setVerified(false);onRecorded();}
        });
      }}]);
    } catch(cause){setError(cause instanceof Error?cause.message:'Review the receipt details.');}
  }
  return <Disclosure title="Record received payment"><SetupCommandStatus writer={writer}/><Notice message="Use for cash or cleared funds already received by Finance. A reported or online payment must finish its existing verification."/>
    <Field label="Amount received (INR)" placeholder="e.g. 500" value={amount} keyboardType="decimal-pad" editable={!locked} onChangeText={value=>{setAmount(value);setVerified(false);}}/>
    <ChoiceMenu label="Payment method" value={method} options={['cash','bank_transfer','cheque'].map(value=>({value,label:value.replaceAll('_',' ')}))} disabled={locked} onChange={value=>{setMethod(value);setVerified(false);}}/>
    <Field label="Receipt or bank reference" placeholder="e.g. receipt number or UTR" value={reference} maxLength={120} editable={!locked} onChangeText={value=>{setReference(value);setVerified(false);}}/>
    <EventToggle label="I verified the funds were received and cleared" value={verified} disabled={locked} onChange={setVerified}/>
    {error?<Notice tone="danger" message={error}/>:null}<Button title="Review receipt" disabled={locked||!verified||!amount||reference.trim().length<3} onPress={review}/>
  </Disclosure>;
}
export function FeesRefund({schoolId,invoice,href,disabled,onRecorded}:{schoolId:string;invoice:Invoice;href:string;disabled:boolean;onRecorded():void}) {
  const writer=useSetupCommand(schoolId,`${href}#refund:${invoice.id}`);
  const [amount,setAmount]=useState(''),[method,setMethod]=useState('bank_transfer'),[reference,setReference]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[error,setError]=useState('');
  const locked=disabled||writer.locked;
  if(!invoice.can_correct||invoice.refund_due_paise<=0)return null;
  function review(){
    try{
      setError('');const paise=feesAmount(amount);
      if(!confirmed||reference.trim().length<3||reason.trim().length<3||paise>invoice.refund_due_paise)throw new Error('Enter a valid refund amount, reference and reason, and confirm the funds were returned.');
      Alert.alert('Record returned funds?',eventMoney(paise)+' · '+reference.trim(),[{text:'Keep reviewing',style:'cancel'},{text:'Record refund',onPress:()=>{void writer.run({operation:'feeRefund',resource:invoice.id,method:'POST',body:{command_id:Crypto.randomUUID(),refund_id:Crypto.randomUUID(),amount_paise:paise,method,reference:reference.trim(),reason:reason.trim(),funds_returned:true}}).then(saved=>{if(saved){setAmount('');setReference('');setReason('');setConfirmed(false);onRecorded();}});}}]);
    }catch(cause){setError(cause instanceof Error?cause.message:'Review the refund details.');}
  }
  return <Disclosure title="Record refund"><SetupCommandStatus writer={writer}/><Notice message={eventMoney(invoice.refund_due_paise)+' refundable. Record only funds already returned.'}/>
    <Field label="Refund amount (INR)" placeholder="e.g. 500" keyboardType="decimal-pad" value={amount} editable={!locked} onChangeText={v=>{setAmount(v);setConfirmed(false);}}/>
    <ChoiceMenu label="Refund method" value={method} options={['cash','bank_transfer','cheque'].map(value=>({value,label:value.replaceAll('_',' ')}))} disabled={locked} onChange={v=>{setMethod(v);setConfirmed(false);}}/>
    <Field label="Refund reference" placeholder="e.g. bank transfer reference" value={reference} editable={!locked} onChangeText={v=>{setReference(v);setConfirmed(false);}}/>
    <Field label="Reason" placeholder="e.g. course fee adjustment" value={reason} editable={!locked} onChangeText={setReason}/>
    <EventToggle label="I confirm these funds have already been returned" value={confirmed} disabled={locked} onChange={setConfirmed}/>
    {error?<Notice tone="danger" message={error}/>:null}<Button title="Review refund" disabled={locked||!confirmed||!amount} onPress={review}/>
  </Disclosure>;
}
