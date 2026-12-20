import { useState } from 'react';
import * as Crypto from 'expo-crypto';
import type { AssessmentDetail } from '../../../packages/contracts/src/assessments';
import type { GradingPolicy } from '../../../packages/contracts/src/academic-reports';
import { useSetupCommand, SetupCommandStatus } from './SetupCommand';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { Button, Field, Notice, Page, Section } from '../ui/components';
import { ChoiceMenu } from '../ui/DomainControls';

export function AssessmentDraftDetailsEditor({ schoolId, href, detail, policies, readError }: {
  schoolId: string; href: string; detail: AssessmentDetail; policies: GradingPolicy[]; readError: boolean;
}) {
  const [source] = useState(detail.assessment);
  const [title,setTitle] = useState(source.title), [maximum,setMaximum] = useState(source.maximum_marks),
    [policy,setPolicy] = useState(source.grading_policy_id ?? ''), [instructions,setInstructions] = useState(source.instructions), [saved,setSaved] = useState(false);
  const writer = useSetupCommand(schoolId,href), navigation = useCampusNavigation(href);
  const locked = writer.locked || readError || detail.assessment.revision !== source.revision;
  const valid = title.trim().length >= 2 && /^\d+(?:\.\d{1,2})?$/.test(maximum.trim()) && Number(maximum)>0 && Number(maximum)<=100000;
  const dirty = title !== source.title || maximum !== source.maximum_marks || policy !== (source.grading_policy_id ?? '') || instructions !== source.instructions;
  const activePolicies = policies.filter(item => item.status === 'active');
  const query = new URLSearchParams(href.split('?')[1] ?? ''); query.delete('edit');
  const back = `${href.split('?')[0]}?${query}`;
  useScreenExitGuard({dirty:dirty && !saved && !writer.pending,blocked:writer.busy});
  return <Page title="Edit assessment draft">
    <ScreenBack title="Assessment" fallbackHref={back} disabled={writer.busy} />
    <SetupCommandStatus writer={writer} />
    <Section title="Assessment details">
      <Field label="Title" placeholder="e.g. Midterm assessment" value={title} onChangeText={setTitle} editable={!locked} maxLength={160} />
      <Field label="Maximum marks" placeholder="e.g. 100" value={maximum} onChangeText={setMaximum} keyboardType="decimal-pad" editable={!locked} />
      <ChoiceMenu showLabel label="Grading policy" value={policy} options={[{value:'',label:'Marks only'}, ...activePolicies.map(item => ({value:item.id,label:`${item.name} · Version ${item.version}`}))]} onChange={setPolicy} disabled={locked} />
      {!activePolicies.length ? <Notice message="Activate a grading policy in Reports & remarks to use it here." /> : null}
      <Field label="Instructions" placeholder="e.g. Bring a calculator" multiline value={instructions} onChangeText={setInstructions} maxLength={2000} editable={!locked} />
      <Notice message="The selected policy is recorded with this draft and fixed when the result register is opened." />
      <Button title="Save draft changes" disabled={locked || !dirty || !valid || !!policy && !activePolicies.some(item=>item.id===policy)} onPress={() => {
        void writer.run({operation:'assessmentDraftDetails',resource:source.id,method:'POST',body:{expected_revision:source.revision,idempotency_key:Crypto.randomUUID(),
          note:'Updated assessment draft details',draft_details:{title:title.trim(),maximum_marks:Number(maximum),grading_policy_id:policy || null,instructions:instructions.trim()}}})
          .then(result=>{if(result){setSaved(true);navigation.complete(back);}});
      }} />
    </Section>
  </Page>;
}
