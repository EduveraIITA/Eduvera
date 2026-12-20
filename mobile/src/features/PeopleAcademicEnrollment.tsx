import { discardPeopleReview } from '../lib/discard-people-review';
import { DiscardRetainedPeopleReview } from './people/DiscardRetainedPeopleReview';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/SessionProvider';
import { useEnrollmentAcademicSetup } from '../lib/use-enrollment-academic-setup';
import { apiFetch, captureApiContext, getApiOrigin, readCurrentSession } from '../lib/api';
import { checkNewPeopleReviewExpiry, enrollmentChoiceLabel, enrollmentPeriodLabel, peopleReviewExpired, type EnrollmentOption } from '../lib/people-lifecycle';
import { studentIntakeAcceptedPerson, studentIntakeEnrollmentMatches, studentIntakeInput, studentIntakeRefreshPath, validStudentIntakeReview, type StudentIntakeGuardian, type StudentIntakeInput, type StudentIntakeReview } from '../lib/people-academic-enrollment';
import { useStudentIntakeReview } from '../lib/people-academic-review';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { Button, Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { LabeledSwitch, ChoiceMenu, ControlButton, Facts, InfoDisclosure } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { PeopleAcademicGuardianPicker } from './PeopleAcademicIdentityPicker';
import { DomainText } from './DomainScreenSupport';

export function PeopleAcademicEnrollment({href,onNavigate,options,authority,onRefresh}:{href:string;onNavigate:(href:string)=>void;options:EnrollmentOption[];authority:boolean;onRefresh:()=>void}){
 const session=useSession(),schoolId=session.schoolId!,cache=useQueryClient(),navigation=useCampusNavigation(href),retained=useStudentIntakeReview(session.scopeKey,schoolId),root=`/api/v1/schools/${schoolId}/people`,retainedRef=useRef(retained.saved);retainedRef.current=retained.saved;
 const captureOperation=useOperationContext(JSON.stringify([href,schoolId,'student-intake',retained.saved?.review.id??null]));
 const [first,setFirst]=useState(''),[last,setLast]=useState(''),[admission,setAdmission]=useState(''),[birth,setBirth]=useState(''),[optionId,setOptionId]=useState(''),[roll,setRoll]=useState(''),[date,setDate]=useState(''),[guardianMode,setGuardianMode]=useState<'new'|'existing'|'none'>('new'),[guardianFirst,setGuardianFirst]=useState(''),[guardianLast,setGuardianLast]=useState(''),[phone,setPhone]=useState(''),[email,setEmail]=useState(''),[existing,setExisting]=useState<{id:string;name:string;phone:string}|null>(null),[relationship,setRelationship]=useState<StudentIntakeInput['relationship']>('guardian'),[leave,setLeave]=useState(false),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[expiredId,setExpiredId]=useState(''),[error,setError]=useState(''),[confirmed,setConfirmed]=useState<{studentId:string;personId:string}|null>(null),confirmedRef=useRef<{studentId:string;personId:string}|null>(null);
 const [addedAnother, setAddedAnother] = useState(false);
 const writer=useNativePendingAction<unknown>({domain:'people',ownerHref:href,captureOperation,refreshPath:`${root}/participants?page=1`,scope:{actorId:session.user!.id,schoolId,mode:session.environment.mode,namespaceId:session.environment.namespace_id??null,origin:getApiOrigin()},resolveRefreshPath:(value,action)=>studentIntakeRefreshPath(value,action,retainedRef.current),accepted:async(value,assertCurrent,action)=>{const saved=retainedRef.current;if(!saved)throw new Error('The original securely reviewed enrollment is required for recovery.');const result=studentIntakeAcceptedPerson(value,action,saved);assertCurrent();const lifecycle=await apiFetch(`/api/v1/people/students/${result.studentId}/enrollment-lifecycle?school_id=${schoolId}`);assertCurrent();if(!studentIntakeEnrollmentMatches(lifecycle,saved))throw new Error('The enrolled placement did not match the exact reviewed class, term, roll and date.');await cache.invalidateQueries({queryKey:['campus',session.scopeKey],refetchType:'none'});assertCurrent();confirmedRef.current=result;setConfirmed(result);}});
 const review=retained.saved?.review,option=options.find(item=>`${item.class_section_id}:${item.term_id}`===optionId),expired=!!review&&(expiredId===review.id||session.environment.mode==='live'&&peopleReviewExpired(review.expires_at,Date.now())),blocked=writer.locked||busy||retained.blocked||!retained.ready||!authority||!!session.environment.unavailable;
 const draft = [first, last, admission, birth, optionId, roll, date, guardianMode, guardianFirst, guardianLast, phone, email, existing?.id, relationship, leave];
 const dirty = [first, last, admission, birth, optionId, roll, date, guardianFirst, guardianLast, phone, email, existing?.id, leave].some(Boolean)
   || guardianMode !== 'new' || relationship !== 'guardian';
 useScreenExitGuard({dirty:dirty&&!review&&!writer.action&&!confirmed,draftSignature:JSON.stringify(draft),blocked:busy||writer.busy,title:'Leave new learner intake?',message:'Unsaved enrollment details will be discarded.'});
 const noPlacement = authority && !options.length && !review && !writer.action && !confirmed;
 const setup = useEnrollmentAcademicSetup(schoolId, noPlacement);
 const guardian:StudentIntakeGuardian=guardianMode==='none'?null:guardianMode==='existing'?{mode:'existing',id:existing?.id??''}:{mode:'new',first_name:guardianFirst,last_name:guardianLast,phone,email};
 const finish = async (assertCurrent: () => void, addAnother = false) => {
   const result = confirmedRef.current;
   if (!result) throw new Error('The enrollment result has not been confirmed.');
   await retained.clear(assertCurrent);
   assertCurrent();
   if (!addAnother) {
     navigation.complete(`/areas/people/records?student=${result.studentId}`);
     return;
   }
   confirmedRef.current = null; setConfirmed(null);
   setFirst(''); setLast(''); setAdmission(''); setBirth('');
   setOptionId(''); setRoll(''); setDate('');
   setGuardianMode('new'); setGuardianFirst(''); setGuardianLast(''); setPhone(''); setEmail(''); setExisting(null);
   setRelationship('guardian'); setLeave(false); setVerified(false); setExpiredId('');
   setAddedAnother(true);
   onRefresh();
 };
 const preview=async()=>{setBusy(true);setError('');setAddedAnother(false);try{const context=captureApiContext();if(!option||!authority)throw new Error('Choose a current class and active term.');const input=studentIntakeInput({schoolId,first,last,admission,birth,date,roll,option,guardian,relationship,leave}),value=await apiFetch<StudentIntakeReview>('/api/v1/people/enrollment-reviews',{method:'POST',body:JSON.stringify(input)});context.assertCurrent();if(!validStudentIntakeReview(value,schoolId,input))throw new Error('The server review did not match these exact enrollment and guardian choices.');await retained.retain(value);context.assertCurrent();setVerified(false);}catch(cause){setError(cause instanceof Error?cause.message:'The enrollment could not be reviewed.');}finally{setBusy(false);}};
 const commit=async(addAnother = false)=>{if(!review||!retained.saved||!verified||blocked)return;setBusy(true);setError('');try{const context=captureApiContext();if(await checkNewPeopleReviewExpiry(review.expires_at,{actorId:session.user!.id,schoolId,environment:session.environment},{assertCurrent:context.assertCurrent,readSession:()=>readCurrentSession()})){setExpiredId(review.id);setVerified(false);throw new Error('This review expired. Edit the kept details and obtain a fresh review.');}const done=await writer.run({endpoint:`/api/v1/people/enrollment-reviews/${review.id}/commit`,body:{},serverKey:'review_id',source:{kind:'enrollment_review',sourceId:review.id,revision:0,fingerprint:retained.saved.fingerprint}});context.assertCurrent();if(done)await finish(context.assertCurrent, addAnother);}catch(cause){setError(cause instanceof Error?cause.message:'The exact enrollment could not be confirmed.');}finally{setBusy(false);}};
 const recover=async()=>{setBusy(true);setError('');try{const context=captureApiContext();if(await writer.recover()){context.assertCurrent();await finish(context.assertCurrent);}}catch(cause){setError(cause instanceof Error?cause.message:'The original enrollment remains retained.');}finally{setBusy(false);}};
 const matchingCommit = !!review && writer.action?.source?.kind === 'enrollment_review' && writer.action.source.sourceId === review.id;
 const canEditReview = !!review && !busy && !retained.blocked && (matchingCommit ? writer.canDiscardReview && !writer.busy : !writer.locked);
 const edit = async () => {
   if (!review || !canEditReview) return;
   setBusy(true); setError('');
   try {
     const context = captureApiContext();
     if (matchingCommit) {
       if (!await writer.discardReview()) return;
     } else {
       const result = await discardPeopleReview('enrollment-reviews', review.id, context.assertCurrent);
       if (result === 'committed') throw new Error('This enrollment already saved. Refresh the current record.');
     }
     context.assertCurrent();
     const input = review.input;
     setFirst(input.first_name); setLast(input.last_name); setAdmission(input.admission_number); setBirth(input.date_of_birth ?? '');
     setOptionId(`${input.class_section_id}:${input.term_id}`); setRoll(String(input.roll_number)); setDate(input.enrolled_on);
     setRelationship(input.relationship); setLeave(input.can_authorize_leave); setGuardianMode(input.guardian?.mode ?? 'none');
     if (input.guardian?.mode === 'new') {
       setGuardianFirst(input.guardian.first_name); setGuardianLast(input.guardian.last_name); setPhone(input.guardian.phone); setEmail(input.guardian.email);
     } else if (input.guardian?.mode === 'existing') setExisting(review.guardian ? { ...review.guardian } : null);
     await retained.clear(context.assertCurrent);
     setVerified(false);
   } catch (cause) { setError(cause instanceof Error ? cause.message : 'The reviewed details were kept.'); }
   finally { setBusy(false); }
 };

 const calendarChoice = review && options.find(item => item.class_section_id === review.input.class_section_id && item.term_id === review.input.term_id);
 return <Page avoidDockOverlap title="Enroll a new learner" onRefresh={onRefresh}><ScreenBack title="Back to People records" disabled={busy||writer.busy} fallbackHref="/areas/people/records"/>{addedAnother?<Notice tone="success" message="Learner enrolled. You can add another learner."/>:null}{error||retained.error||writer.error?<Notice tone="warning" message={error||retained.error||writer.error}/>:null}{!retained.ready?<Loading/>:null}{!authority?<Notice tone="warning" message="Current enrollment permission could not be refreshed. Your intake details are kept; refresh before committing a new review."/>:null}{!matchingCommit ? <DiscardRetainedPeopleReview writer={writer} disabled={busy}/> : null}{writer.resumeHref?<Button title="Return to retained People action" onPress={()=>onNavigate(writer.resumeHref!)}/>:writer.action?<><Notice message="The original review and commit are securely retained. Recovery uses its exact review ID and original world, even after the review’s expiry. A new enrollment is blocked until it is resolved."/><Button title={writer.action.phase==='accepted'?'Confirm enrolled learner':'Recover exact reviewed enrollment'} busy={busy||writer.busy} disabled={!retained.ready||retained.blocked||!retained.saved} onPress={()=>void recover()}/></>:null}
  {confirmed&&!writer.action?<><Notice tone="success" message="The learner and reviewed enrollment are confirmed."/><Button title="Open confirmed learner" busy={busy} onPress={()=>{const context=captureApiContext();void finish(context.assertCurrent).catch(cause=>setError(cause instanceof Error?cause.message:'The review could not be cleared.'));}}/></>:review?<Section title="Review new learner enrollment"><Facts items={[{label:'Learner',value:`${review.input.first_name} ${review.input.last_name}`.trim()},{label:'Admission',value:review.input.admission_number},{label:'Class',value:review.class_name},{label:'Teaching period',value:calendarChoice ? enrollmentPeriodLabel(calendarChoice) : review.term_name},{label:'Roll',value:String(review.input.roll_number)},{label:'Enrolled on',value:review.input.enrolled_on},{label:'Birth date',value:review.input.date_of_birth||'Not supplied'},{label:'Guardian',value:review.guardian?`${review.guardian.name} · ${review.guardian.phone}`:'None'},{label:'Guardian choice',value:review.input.guardian?.mode==='new'?'Create a separate guardian':review.input.guardian?.mode==='existing'?'Exact existing guardian':'None'},{label:'Relationship',value:review.input.relationship},{label:'Leave-signing permission',value:review.input.can_authorize_leave?'Explicitly granted for this guardian relationship':'Not granted'}]}/>{review.warnings.map((warning,index)=><Notice key={index} tone="warning" message={warning}/>)}<Notice message={`Review expires ${new Date(review.expires_at).toLocaleString()}. Current records are checked again when you confirm. App access is set up separately.`}/>{expired?<Notice tone="warning" message="This review expired. Its details are kept; obtain a fresh review before starting a new commit."/>:null}<LabeledSwitch label="I verified this learner and the guardian details and permissions" value={verified} disabled={blocked||expired} onChange={setVerified}/><Button title="Confirm reviewed enrollment" disabled={blocked||expired||!verified} busy={busy||writer.busy} onPress={()=>void commit()}/><ControlButton title="Confirm and add another" disabled={blocked||expired||!verified} onPress={()=>void commit(true)}/><ControlButton title="Discard review and edit details" disabled={!canEditReview} onPress={()=>void edit()}/></Section>:noPlacement?<Section title="Set up a class and term first">
   
   {setup.available ? <Button title="Open academic setup" disabled={blocked} onPress={() => onNavigate(`/more/setup/institution/academics?${new URLSearchParams({school:schoolId,from_enrollment:'1'})}`)} />
     : setup.pending ? <Loading /> : <Notice message="Ask your campus administrator to add a class and an active term, then refresh this form." />}
   <ControlButton title="Refresh class choices" onPress={onRefresh} />
 </Section>:authority||dirty?<>
   <ControlButton title="Find an existing campus person" disabled={blocked} onPress={()=>onNavigate('/areas/people/participants')}/>
   <Section title="Learner details"><Field label="First name" placeholder="e.g. Asha" value={first} maxLength={150} editable={!blocked} onChangeText={setFirst}/><Field label="Last name" placeholder="e.g. Mehta" value={last} maxLength={150} editable={!blocked} onChangeText={setLast}/><Field label="Admission number" value={admission} maxLength={64} autoCapitalize="characters" editable={!blocked} onChangeText={setAdmission}/><TemporalField label="Birth date · optional" mode="date" value={birth} disabled={blocked} onChange={setBirth}/></Section>
   <Section title="Class placement"><ChoiceMenu label="Class and teaching period" wrapSelectedLabel value={optionId} options={options.map(item=>({value:`${item.class_section_id}:${item.term_id}`,label:enrollmentChoiceLabel(item)}))} disabled={blocked} onChange={value=>{const selected=options.find(item=>`${item.class_section_id}:${item.term_id}`===value);if(selected){setOptionId(value);setRoll(selected.next_roll<=32767?String(selected.next_roll):'');setDate(selected.today<selected.starts_on?selected.starts_on:selected.today>selected.ends_on?selected.ends_on:selected.today);}}}/><Field label="Roll number" value={roll} maxLength={5} keyboardType="number-pad" editable={!blocked} onChangeText={setRoll}/><TemporalField label="Enrolled on" mode="date" value={date} disabled={blocked} onChange={setDate}/></Section>
   <Section title="Guardian relationship"><ChoiceMenu label="Guardian identity" value={guardianMode} options={[{value:'new',label:'Create a new guardian'},{value:'existing',label:'Select existing guardian'},{value:'none',label:'No guardian'}]} disabled={blocked} onChange={value=>{setGuardianMode(value as 'new'|'existing'|'none');setExisting(null);if(value==='none')setLeave(false);}}/>{guardianMode==='new'?<><Field label="Guardian first name" value={guardianFirst} maxLength={150} editable={!blocked} onChangeText={setGuardianFirst}/><Field label="Guardian last name" value={guardianLast} maxLength={150} editable={!blocked} onChangeText={setGuardianLast}/><Field label="Guardian contact phone" value={phone} maxLength={25} keyboardType="phone-pad" editable={!blocked} onChangeText={setPhone}/><Field label="Guardian email · optional" value={email} maxLength={254} keyboardType="email-address" autoCapitalize="none" editable={!blocked} onChangeText={setEmail}/><InfoDisclosure title="Matching an existing guardian"><DomainText>To keep the same person record, choose the existing guardian. A matching phone or name will appear as a warning during review.</DomainText></InfoDisclosure></>:guardianMode==='existing'?<><PeopleAcademicGuardianPicker disabled={blocked} onSelect={setExisting}/>{existing?<Row title={existing.name} detail={existing.phone} status="Explicitly selected"/>:null}</>:null}{guardianMode!=='none'?<><ChoiceMenu label="Relationship" value={relationship} options={[{value:'mother',label:'Mother'},{value:'father',label:'Father'},{value:'guardian',label:'Guardian'}]} disabled={blocked} onChange={value=>setRelationship(value as StudentIntakeInput['relationship'])}/><LabeledSwitch label="Allow this guardian to sign leave requests" value={leave} disabled={blocked} onChange={setLeave}/><DomainText>Grant this after verifying the guardian’s authority. Collection and app access are managed separately.</DomainText></>:null}</Section><Button title="Review new enrollment" disabled={blocked||!option} busy={busy} onPress={()=>void preview()}/>
  </>:<Empty title="Enrollment access could not be confirmed" onRetry={onRefresh}/>}
 </Page>;
}
