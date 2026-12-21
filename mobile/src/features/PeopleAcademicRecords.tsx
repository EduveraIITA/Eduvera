import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { DirectoryStudent } from '../../../packages/contracts/src/wire/features/people/api';
import type { EnrollmentOption } from '../lib/people-lifecycle';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { ScreenBack } from '../ui/BackNavigation';
import { Button, Empty, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton } from '../ui/DomainControls';
import { PeopleAcademicEnrollment } from './PeopleAcademicEnrollment';

export function PeopleAcademicRecords({href,onNavigate}:{href:string;onNavigate:(href:string)=>void}){
 const session=useSession();if(!session.schoolId||!session.user||session.environment.unavailable)return <Page title="People records"><Empty title="Confirm your campus and environment"/></Page>;
 return <RecordsWorkspace key={session.scopeKey} {...{href,onNavigate}} schoolId={session.schoolId}/>;
}
function RecordsWorkspace({href,onNavigate,schoolId}:{href:string;onNavigate:(href:string)=>void;schoolId:string}){
 const params=new URLSearchParams(href.split('?')[1]??''),create=params.get('create')==='student',search=params.get('search')??'',initial=params.get('initial')??'',cursor=params.get('cursor'),classFilter=params.get('class_section_id')??'',termFilter=params.get('term_id')??'',stateFilter=params.get('enrollment_state')??'',[draft,setDraft]=useState(search);
 useEffect(() => setDraft(search), [search]);
 const options=useApi<{results:EnrollmentOption[]}>(`/api/v1/people/enrollment-options?school_id=${schoolId}`),path=`/api/v1/people/students?${new URLSearchParams({school_id:schoolId,search,...(initial?{initial}:{}),...(cursor?{cursor}:{}),...(classFilter?{class_section_id:classFilter}:{}),...(termFilter?{term_id:termFilter}:{}),...(stateFilter?{enrollment_state:stateFilter}:{})})}`,students=useApi<{results:DirectoryStudent[];next_cursor:string|null}>(create?null:path);
 const hrefWith=(values:Record<string,string>)=>{const next=new URLSearchParams(params);for(const [key,value]of Object.entries(values)){if(value)next.set(key,value);else next.delete(key);}return `/areas/people/records${next.size?`?${next}`:''}`;};
 const authority=options.isSuccess&&!options.isError;
 const nextCursor = students.isSuccess && !students.isError ? students.data.next_cursor : null;
 const enrollmentStatus = authority ? undefined : options.isPending ? 'Checking enrollment access' : 'Enrollment access required';
 if(params.getAll('create').length>1||params.getAll('search').length>1||params.getAll('initial').length>1||initial&&!/^[A-Z]$/.test(initial)||search.length>80)return <Page title="People records"><Empty title="This records link has invalid filters"/><Button title="Open People records" onPress={()=>onNavigate('/areas/people/records')}/></Page>;
 if(create)return <PeopleAcademicEnrollment key="new-student" {...{href,onNavigate,authority}} options={options.data?.results??[]} onRefresh={()=>void options.refetch()}/>;
 return <Page title="People records" refreshing={students.isRefetching || options.isRefetching} onRefresh={() => { void students.refetch(); void options.refetch(); }}>
   <ScreenBack title="Back to People" fallbackHref="/areas/people" />
   {options.isError ? <Notice tone="warning" message={options.error?.message ?? 'Enrollment changes are unavailable. Refresh to check access.'} /> : null}
   <Button title="Enroll new learner" disabled={!authority} onPress={() => onNavigate(hrefWith({ create: 'student', cursor: '' }))} />
   <Section title="Learners">
     <SearchField label="Find learner" submitLabel="Search learners" placeholder="Name or admission number" value={draft}
       onChangeText={value => setDraft(value.slice(0, 80))} onSubmit={() => onNavigate(hrefWith({ search: draft.trim(), cursor: '' }))}
       onClear={() => { setDraft(''); onNavigate(hrefWith({ search: '', cursor: '' })); }} />
     <View style={{flexDirection:'row', flexWrap:'wrap',gap:8}}>
     <ChoiceMenu label="Name initial" value={initial} options={[{ value: '', label: 'All names' }, ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', value => ({ value, label: value }))]}
       onChange={value => onNavigate(hrefWith({ initial: value, cursor: '' }))} />
     <ChoiceMenu label="Enrollment status" value={stateFilter} options={[{value:'',label:'All enrollments'},{value:'current',label:'Current enrollment'},{value:'unplaced',label:'No current enrollment'}]} onChange={value=>onNavigate(hrefWith({enrollment_state:value,class_section_id:'',term_id:'',cursor:''}))}/>
     {stateFilter!=='unplaced'&&authority?<><ChoiceMenu label="Class" value={classFilter} options={[{value:'',label:'All classes'},...Array.from(new Map((options.data?.results??[]).map(item=>[item.class_section_id,{value:item.class_section_id,label:item.class_name}])).values())]} onChange={value=>onNavigate(hrefWith({class_section_id:value,cursor:''}))}/><ChoiceMenu label="Term" value={termFilter} options={[{value:'',label:'All terms'},...Array.from(new Map((options.data?.results??[]).map(item=>[item.term_id,{value:item.term_id,label:item.term_name}])).values())]} onChange={value=>onNavigate(hrefWith({term_id:value,cursor:''}))}/></>:null}
     </View>
     {students.isPending ? <Loading /> : students.isError || !students.data ? <Empty title="Learner records could not load" message={students.error?.message} onRetry={() => void students.refetch()} />
       : students.data.results.length ? <ListGroup inset>{students.data.results.map((student, index) => {
         const placement = [student.class_name ?? 'No current class', student.term_name, student.roll_number ? `Roll ${student.roll_number}` : null].filter(Boolean).join(' · ');
         const guardians = student.guardians.map(guardian => `${guardian.name} (${guardian.relationship})`).join(' · ');
         return <Row key={student.id} variant="plain" separator={index > 0} title={student.name}
           detail={[`${student.admission_number} · ${placement}`, guardians].filter(Boolean).join('\n')}
           status={student.has_account ? 'App account' : 'No app account'} statusTone="muted"
           attentionHref={`/areas/people/records?student=${student.id}`} onPress={() => onNavigate(`/areas/people/records?student=${student.id}`)} />;
       })}</ListGroup> : <Empty title={search || initial || classFilter || termFilter || stateFilter ? 'No matching learners' : 'No enrolled learners yet'} />}
     {cursor || nextCursor ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
       {cursor ? <ControlButton title="First records" onPress={() => onNavigate(hrefWith({ cursor: '' }))} /> : null}
       {nextCursor ? <ControlButton title="More learners" onPress={() => onNavigate(hrefWith({ cursor: nextCursor }))} /> : null}
     </View> : null}
   </Section>
   <Section title="Enrollment tools"><ListGroup inset>
     <Row variant="plain" title="Import enrollment CSV" detail="Review learner records before importing" status={enrollmentStatus} statusTone="muted"
       onPress={authority ? () => onNavigate(`/areas/people/import?school=${schoolId}`) : undefined} />
     <Row variant="plain" separator title="Promote a class" detail="Review current enrollments for the next term" status={enrollmentStatus} statusTone="muted"
       onPress={authority ? () => onNavigate(`/more/setup/institution/promotion?school=${schoolId}`) : undefined} />
   </ListGroup></Section>
 </Page>;
}
