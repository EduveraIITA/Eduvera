import { useState } from 'react';
import * as Crypto from 'expo-crypto';
import type { AssessmentCycle } from '../../../packages/contracts/src/assessments';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { SetupCommandStatus, useSetupCommand } from './SetupCommand';
import { Button, Field, Notice, Page, Section } from '../ui/components';
import { Facts, ControlButton } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { nativeCalendarValidDate } from '../lib/native-calendar';

export function AssessmentCycleManager({ schoolId, href, cycle, readError, onNavigate }: {
  schoolId: string; href: string; cycle: AssessmentCycle; readError: boolean; onNavigate(href: string): void;
}) {
  const writer = useSetupCommand(schoolId, href), navigation = useCampusNavigation(href);
  const [source] = useState(cycle), [editing, setEditing] = useState(false), [archiving, setArchiving] = useState(false), [saved, setSaved] = useState(false);
  const [name, setName] = useState(cycle.name), [code, setCode] = useState(cycle.code), [label, setLabel] = useState(cycle.result_label),
    [start, setStart] = useState(cycle.starts_on), [end, setEnd] = useState(cycle.ends_on), [reason, setReason] = useState('');
  const params = new URLSearchParams(href.split('?')[1] ?? ''); params.delete('cycle');
  const back = `${href.split('?')[0]}${params.size ? `?${params}` : ''}`;
  const locked = writer.locked || readError || cycle.revision !== source.revision;
  const dirty = editing && (name !== source.name || code !== source.code || label !== source.result_label || start !== source.starts_on || end !== source.ends_on) || archiving && !!reason;
  useScreenExitGuard({ dirty: dirty && !saved && !writer.pending, blocked: writer.busy });
  function submit(action: 'edit' | 'archive') {
    if (locked) return;
    const body = { action, expected_revision: source.revision, command_id: Crypto.randomUUID(),
      ...(action === 'edit' ? { name:name.trim(),code:code.trim().toUpperCase(),result_label:label.trim(),starts_on:start,ends_on:end } : { reason:reason.trim() }) };
    void writer.run({ operation:'assessmentCycle',resource:source.id,method:'PATCH',body }).then(result => {
      if (result) { setSaved(true); navigation.complete(back); }
    });
  }
  return <Page title={source.name}>
    <ScreenBack title="Back to assessments" fallbackHref={back} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />
    <Facts items={[{label:'Teaching period',value:source.term_name},{label:'Dates',value:`${source.starts_on} – ${source.ends_on}`},
      {label:'Assessments',value:String(source.assessment_count)},{label:'Published',value:String(source.published_count)},{label:'Status',value:source.status}]} />
    {readError || cycle.revision !== source.revision ? <Notice tone="warning" message="The cycle changed. Reopen its current record before making changes." /> : null}
    {source.status !== 'archived' && !editing && !archiving ? <>
      {source.status === 'active' ? <Button title="Plan an assessment in this cycle" disabled={locked} onPress={() => {
        const target = new URL(back,'https://thatcampus.invalid'); target.searchParams.set('create','assessment');target.searchParams.set('cycle_id',source.id);
        onNavigate(`${target.pathname}?${target.searchParams}`);
      }} /> : null}
      {!source.assessment_count ? <ControlButton title="Edit cycle" disabled={locked} onPress={() => setEditing(true)} /> : <Notice message="Assessments already use this cycle. Their dates and result context are preserved." />}
      <ControlButton title="Archive cycle" disabled={locked} onPress={() => setArchiving(true)} />
    </> : null}
    {editing ? <Section title="Edit cycle">
      <Field label="Name" placeholder="e.g. Semester 1 assessment" value={name} onChangeText={setName} editable={!locked} maxLength={120} />
      <Field label="Cycle code" placeholder="e.g. S1" value={code} onChangeText={setCode} editable={!locked} maxLength={32} />
      <Field label="Result label" placeholder="e.g. Final result" value={label} onChangeText={setLabel} editable={!locked} maxLength={80} />
      <TemporalField label="Starts" mode="date" value={start} onChange={setStart} disabled={locked} />
      <TemporalField label="Ends" mode="date" value={end} onChange={setEnd} disabled={locked} />
      <Button title="Save cycle changes" disabled={locked || name.trim().length<2 || code.trim().length<2 || label.trim().length<2 || !nativeCalendarValidDate(start) || !nativeCalendarValidDate(end) || start>end} onPress={() => submit('edit')} />
      <ControlButton title="Cancel" disabled={writer.busy} onPress={() => setEditing(false)} />
    </Section> : null}
    {archiving ? <Section title="Archive cycle">
      <Notice message="All open assessments must finish or be cancelled. Published results and the cycle's history remain available." />
      <Field label="Reason" placeholder="e.g. Assessment period complete" value={reason} onChangeText={setReason} editable={!locked} maxLength={500} />
      <Button title="Archive cycle" kind="secondary" disabled={locked || reason.trim().length<3} onPress={() => submit('archive')} />
      <ControlButton title="Keep cycle" disabled={writer.busy} onPress={() => {setArchiving(false);setReason('');}} />
    </Section> : null}
  </Page>;
}
