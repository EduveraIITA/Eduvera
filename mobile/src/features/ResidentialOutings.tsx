import { useState } from 'react';
import { Text, View } from 'react-native';
import type {
  ResidentialOuting, ResidentialOutingDecision, ResidentialOutingFamily,
} from '../../../packages/contracts/src/wire/features/departure/residential-outings';
import { useDepartureCommand } from '../lib/use-departure-command';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { useApi } from '../lib/query';
import { residentialOutingPresentation } from '../lib/residential-outing-presentation';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, Loading, Notice, Row, Section } from '../ui/components';
import { ChoiceMenu } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { useTheme } from '../ui/theme';

const path = (school: string) => `/api/v1/departure/schools/${encodeURIComponent(school)}/residential-outings`;
function OutingSummary({ outing, locale }: { outing: ResidentialOuting; locale?: string | null }) {
  const presentation = residentialOutingPresentation(outing, locale);
  return <Row title={outing.student_name} detail={presentation.detail} status={presentation.status} />;
}

function Recovery({ writer }: { writer: ReturnType<typeof useDepartureCommand> }) {
  if (writer.action?.source && !writer.action.source.kind.startsWith('residential_outing_')) return null;
  return <>
    {writer.error && !writer.resumeHref ? <Notice tone="warning" message={writer.error} /> : null}
    {writer.pending && !writer.resumeHref ? <Button title="Recover outing action" kind="secondary" busy={writer.busy} onPress={() => void writer.recover()} /> : null}
  </>;
}

function outingReference(href: string) {
  return new URLSearchParams(href.split('?')[1] ?? '').get('outing');
}

export function FamilyResidentialOutings({ school, learner, href }: { school:string; learner:string; href:string }) {
  const { colors } = useTheme();
  const { locale } = useInstitutionCalendarPreferences(school);
  const familyPath = `${path(school)}/family/`;
  const focused = outingReference(href);
  const readPath = `${familyPath}?${new URLSearchParams({student_id:learner,...(focused ? {outing_id:focused} : {})})}`;
  const data = useApi<ResidentialOutingFamily>(readPath, {refetchInterval:30_000});
  const writer = useDepartureCommand(() => data.refetch({throwOnError:true}), href, readPath);
  const [open, setOpen] = useState(false);
  const [from,setFrom] = useState(''), [until,setUntil] = useState(''), [due,setDue] = useState('');
  const [destination,setDestination] = useState(''), [reason,setReason] = useState(''), [authority,setAuthority] = useState('');
  const eligibility = useApi<ResidentialOutingFamily>(open && from ? `${readPath}&pickup_from=${encodeURIComponent(from)}` : null);
  const locked = writer.locked || data.isError;
  if (focused && data.isPending) return <Loading label="Opening residential outing…" />;
  if (focused && (data.isError || !data.data?.outings.length))
    return <Empty title="This outing is unavailable" />;
  if (!data.data || (!data.data.can_request && !data.data.outings.length)) return null;
  const current = data.data, choices = eligibility.isError ? [] : eligibility.data?.authorities ?? [];
  const valid = from && until && due && Date.parse(from) < Date.parse(until) && Date.parse(until) <= Date.parse(due) &&
    choices.some(choice => choice.id === authority) && destination.trim().length >= 3 && reason.trim().length >= 3;

  async function submit() {
    if (locked || !valid) return;
    const sent = await writer.runKeyed(familyPath, {
      student_id: learner, authority_id: authority, pickup_from: from, pickup_until: until, return_by: due,
      destination: destination.trim(), reason: reason.trim(),
    }, {kind:'residential_outing_request',sourceId:learner,revision:0});
    if (sent) {
      setOpen(false); setFrom(''); setUntil(''); setDue(''); setAuthority(''); setDestination(''); setReason('');
    }
  }

  return <Section title="Residential outings">
    <Recovery writer={writer} />
    {!focused && current.can_request ? <Button title={open ? 'Close outing request' : 'Request an outing'} kind="secondary"
      disabled={locked} onPress={() => setOpen(!open)} /> : null}
    {!focused && open && current.can_request ? <Section title="Request an outing">
      <Text style={{color:colors.muted,fontSize:14,lineHeight:21}}>Times use the campus time zone · {current.timezone}</Text>
      <TemporalField label="Pickup from" mode="datetime" value={from} onChange={value=>{setFrom(value);setAuthority('');}} disabled={locked} timeZone={current.timezone} precision="minute" resolveRepeatedTimes />
      <TemporalField label="Pickup until" mode="datetime" value={until} onChange={setUntil} disabled={locked} timeZone={current.timezone} precision="minute" resolveRepeatedTimes />
      <TemporalField label="Return by" mode="datetime" value={due} onChange={setDue} disabled={locked} timeZone={current.timezone} precision="minute" resolveRepeatedTimes />
      {from && choices.length ? <ChoiceMenu label="Collecting guardian" showLabel value={authority}
        options={[{value:'',label:'Choose'},...choices.map(choice=>({value:choice.id,label:choice.label}))]}
        onChange={setAuthority} disabled={locked} /> : null}
      {from && eligibility.isError ? <Notice tone="warning" message="Collection authority could not be checked." /> : null}
      {from && eligibility.isSuccess && !choices.length ? <Notice message="Ask the campus to verify collection authority for this date." /> : null}
      <Field label="Destination" placeholder="e.g. Family home" value={destination} onChangeText={setDestination} maxLength={300} editable={!locked} />
      <Field label="Reason for the outing" placeholder="e.g. Family visit" value={reason} onChangeText={setReason} maxLength={500} editable={!locked} multiline />
      <Button title="Send for warden review" disabled={locked || !valid} onPress={() => void submit()} />
    </Section> : null}
    {!data.isError && current.outings.map(outing => <View key={outing.id} style={{gap:8}}>
      <OutingSummary outing={outing} locale={locale} />
      {outing.state === 'submitted' ? <Button title="Withdraw outing request" kind="secondary" disabled={locked} onPress={() => {
        Alert.alert('Withdraw this outing request?', 'The current request will be closed.', [
          {text:'Keep request',style:'cancel'},
          {text:'Withdraw request',onPress:()=>void writer.runKeyed(`${path(school)}/${outing.id}/decision/`,{
            decision:'withdraw', expected_revision:outing.revision, note:'Withdrawn by requesting guardian',
          },{kind:'residential_outing_decision',sourceId:outing.id,revision:outing.revision})},
        ]);
      }} /> : null}
    </View>)}
  </Section>;
}

export function ResidentialOutingReview({ school, href, onNavigate }: { school:string; href:string; onNavigate(value:string):void }) {
  const { locale } = useInstitutionCalendarPreferences(school);
  const focused = outingReference(href);
  const readPath = `${path(school)}/review/${focused ? `?${new URLSearchParams({outing_id:focused})}` : ''}`;
  const queue = useApi<ResidentialOuting[]>(readPath, {refetchInterval:30_000});
  const writer = useDepartureCommand(() => queue.refetch({throwOnError:true}), href, readPath);
  const [selection,setSelection] = useState<{id:string;revision:number;decision:ResidentialOutingDecision} | null>(null);
  const [note,setNote] = useState('');
  const locked = writer.locked || queue.isError;
  const selected = queue.data?.find(record => record.id === selection?.id && record.revision === selection.revision);

  async function decide() {
    if (!selection || !selected || locked || note.trim().length < 3) return;
    const saved = await writer.runKeyed(`${path(school)}/${selected.id}/decision/`, {
      decision:selection.decision,expected_revision:selected.revision,note:note.trim(),
    }, {kind:'residential_outing_decision',sourceId:selected.id,revision:selected.revision});
    if (saved) {setSelection(null);setNote('');}
  }
  return <View style={{gap:12}}>
    <Recovery writer={writer} />
    {queue.isPending ? <Loading /> : queue.isError ? <Empty title="Outings could not load" message={queue.error.message} onRetry={()=>void queue.refetch()} /> :
      !queue.data?.length ? <Empty title={focused ? "This outing is unavailable" : "No residential outing requests"} message={focused ? undefined : "Authorized guardians request outings from Departure. Requests appear here for residential staff to approve or decline."} /> : queue.data.map(outing => <View key={outing.id} style={{gap:8}}>
        <OutingSummary outing={outing} locale={locale} />
        {outing.state === 'approved' ? outing.pickup_href?.startsWith('/areas/departure/manage?') ?
          <Button title={outing.pickup_plan_id ? "Review linked pickup" : "Open pickup preparation"} kind="secondary"
            disabled={locked} onPress={()=>onNavigate(outing.pickup_href!)} /> :
          <Notice message={outing.pickup_plan_id ? "The Departure team has linked the pickup plan." : "The Departure team can prepare pickup from this approval."} />
          : null}
        <View style={{ flexDirection:'row', flexWrap:'wrap', gap:8 }}>
          {outing.state === 'submitted' ? <>
            <Button title="Review approval" kind="secondary" disabled={locked} onPress={()=>{setNote('');setSelection({id:outing.id,revision:outing.revision,decision:'approve'});}} />
            <Button title="Review decline" kind="secondary" disabled={locked} onPress={()=>{setNote('');setSelection({id:outing.id,revision:outing.revision,decision:'decline'});}} />
          </> : outing.state === 'approved' ? <Button title="Review cancellation" kind="secondary" disabled={locked}
            onPress={()=>{setNote('');setSelection({id:outing.id,revision:outing.revision,decision:'cancel'});}} /> : null}
        </View>
        {selected?.id === outing.id && selection ? <>
          <Field label="Note to the guardian" value={note} onChangeText={setNote} maxLength={500} editable={!locked} />
          <Button title={selection.decision === 'approve' ? 'Approve outing' : selection.decision === 'decline' ? 'Decline outing' : 'Cancel outing'}
            disabled={locked || note.trim().length < 3} onPress={()=>void decide()} />
          <Button title="Close review" kind="secondary" disabled={writer.busy} onPress={()=>setSelection(null)} />
        </> : null}
      </View>)}
    {selection && !selected && !queue.isPending && !writer.busy ? <Notice tone="warning" message="This outing changed. Review the current dates before deciding." /> : null}
  </View>;
}
