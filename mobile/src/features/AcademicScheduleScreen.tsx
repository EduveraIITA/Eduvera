import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type { TeacherDay, TeacherDaySummary } from '../../../packages/contracts/src/wire/features/day-plans/api';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, getApiOrigin } from '../lib/api';
import { academicCoverageAvailable, academicCoverageBody, academicCoverageFingerprint, academicCoverageReceipt, academicSummaryMonths, academicSummaryRange, academicTeacherDay, academicTeacherRead, academicTeachingHref, type AcademicTeacherPeriod } from '../lib/academic-schedule-policy';
import { nativeCalendarDay, nativeCalendarShiftDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { useOperationContext } from '../lib/use-operation-context';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { ControlButton, Facts, SegmentedControl } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { useWorkspaceUiSurface } from '../ui/WorkspaceUiProvider';
import { workspaceUiInput, workspaceUiPress } from '../lib/workspace-ui-controls';

type Props={href:string;schoolId:string;timeZone:string;onNavigate(href:string):void;assistantFeature?:string | undefined};
function changed(href:string,values:Record<string,string>) {const q=new URLSearchParams(href.split('#')[0]!.split('?')[1]??'');for(const [key,value] of Object.entries(values))value?q.set(key,value):q.delete(key);return href.split('#')[0]!.split('?')[0]+(q.size?'?'+q:'');}
export function AcademicScheduleScreen(props:Props) {
  const {environment,scopeKey}=useSession(),q=new URLSearchParams(props.href.split('#')[0]!.split('?')[1]??'');let today='';
  try{today=nativeCalendarDay(environment.mode==='simulation'?environment.virtual_clock?.now??'':Date.now(),props.timeZone);}catch{}
  const date=q.get('date')??today;
  if(!nativeCalendarValidDate(date)||['date','coverage','source','school'].some(key=>q.getAll(key).length>1)||q.has('school')&&q.get('school')!==props.schoolId)return <Page title="Teaching schedule"><Empty title="This academic schedule link is unavailable" message="Choose a valid date in your current campus and selected world."/></Page>;
  return <AcademicTeacherDay key={`${scopeKey}:${date}:${q.get('coverage')??''}`} {...props} date={date} today={today}/>;
}
function AcademicTeacherDay({href,schoolId,timeZone,date,today,onNavigate,assistantFeature}:Props&{date:string;today:string}) {
  const {user,environment,scopeKey}=useSession(),focused=useIsFocused(),cache=useQueryClient(),{onNavigate:navigate}=useCampusNavigation(href),q=new URLSearchParams(href.split('#')[0]!.split('?')[1]??''),view=['month','year'].includes(q.get('view')??'')?q.get('view')!:'day';
  const path=academicTeacherRead(schoolId,date),query=useApi<TeacherDay>(path,{refetchInterval:15_000}),range=academicSummaryRange(date,view),summary=useApi<TeacherDaySummary>(`/api/v1/day-plans/teacher/summary?${new URLSearchParams({school_id:schoolId,...range})}`);
  let day:TeacherDay|undefined,sourceError='';try{if(query.data)day=academicTeacherDay(query.data,date,user!.id);}catch(cause){sourceError=cause instanceof Error?cause.message:'The exact teaching source is unavailable.';}
  const selected=day?.periods.find(row=>row.id===q.get('coverage')),[saved,setSaved]=useState(''),captureOperation=useOperationContext(JSON.stringify([href,schoolId,date,q.get('coverage')]));
  const write=useNativePendingAction<TeacherDay>({scope:{actorId:user!.id,schoolId,mode:environment.mode,namespaceId:environment.namespace_id??null,origin:getApiOrigin()},domain:'schedule',ownerHref:href,refreshPath:path,captureOperation,resolveRefreshPath:academicCoverageReceipt,
    accepted:async(value,check,action)=>{const readDate=new URL(action.refreshPath,'https://thatcampus.invalid').searchParams.get('date')!,current=academicTeacherDay(value,readDate,user!.id),period=current.periods.find(row=>row.id===action.source?.sourceId);if(period&&period.response_revision<action.source!.revision+1)throw new Error('The response was acknowledged, but its current published source has not refreshed.');check();cache.setQueryData(['campus',scopeKey,action.refreshPath],current);setSaved(action.source!.sourceId);await cache.invalidateQueries({queryKey:['campus',scopeKey],predicate:item=>typeof item.queryKey[2]==='string'&&item.queryKey[2].startsWith('/api/v1/day-plans/teacher/summary?')});check();}});
  const locked=write.locked||!focused||query.isError||!!sourceError||environment.unavailable===true;
  const dateDestination=(value:string,nextView=view)=>changed(href,{date:value,view:nextView,coverage:'',day_plan_id:'',day_plan_revision:'',schedule_id:'',schedule_revision:'',attention_notification_id:''});
  const selectDate=(value:string,nextView=view)=>navigate(dateDestination(value,nextView));
  const canChooseDate = focused && !write.locked && !environment.unavailable;
  useWorkspaceUiSurface(assistantFeature ? {
    feature:assistantFeature, href, title:'Teaching schedule',
    state:query.isError || sourceError ? 'blocked' : query.isFetching ? 'loading' : day ? 'ready' : 'blocked',
    summary:`Teaching schedule for ${date}. Times use ${timeZone}.`,
    controls:[
      workspaceUiInput({ id:'date', kind:'date', label:'Teaching date', value:date, enabled:canChooseDate,
        onChange:(value, action)=>nativeCalendarValidDate(value) && action.navigate(dateDestination(value)) }),
      workspaceUiPress({ id:'previous-day', label:'Previous day', enabled:canChooseDate,
        onPress:action=>action.navigate(dateDestination(nativeCalendarShiftDay(date,-1))) }),
      workspaceUiPress({ id:'next-day', label:'Next day', enabled:canChooseDate,
        onPress:action=>action.navigate(dateDestination(nativeCalendarShiftDay(date,1))) }),
      ...(today && date!==today ? [workspaceUiPress({ id:'today', label:'Today', enabled:canChooseDate,
        onPress:action=>action.navigate(dateDestination(today)) })] : []),
    ],
  } : undefined);
  const exactDay=!!q.get('day_plan_id')&&!q.get('schedule_id')&&day?.periods.some(row=>row.day_plan_id===q.get('day_plan_id')&&row.plan_version===Number(q.get('day_plan_revision'))),exactSchedule=!!q.get('schedule_id')&&!q.get('day_plan_id')&&day?.schedule_sources?.some(row=>row.id===q.get('schedule_id')&&row.revision===Number(q.get('schedule_revision')));
  const periodStatus=(row:AcademicTeacherPeriod)=>row.cancelled?'Cancelled':({pending:'Your response needed',accepted:'You accepted',declined:'Unavailable · campus notified',not_required:'Scheduled',unassigned:'Not assigned'}[row.coverage_status]);
  return <Page title="Teaching schedule" subtitle={`${date} · ${day?.context.timezone??timeZone}`} refreshing={query.isRefetching||summary.isRefetching} onRefresh={()=>{void query.refetch();void summary.refetch();}}><ScreenBack title="Back to timetable" fallbackHref="/areas/timetable" disabled={write.busy}/>
    {write.error?<Notice tone="danger" message={write.error}/>:null}{write.resumeHref?<ControlButton title="Return to retained schedule action" onPress={()=>onNavigate(write.resumeHref!)}/>:write.action?<><Notice message="The exact original response is retained. Resolve it before changing its intent."/><ControlButton title={write.action.phase==='accepted'?'Refresh acknowledged response':'Retry identical response'} busy={write.busy} onPress={()=>void write.recover()}/></>:null}
    {saved?<Notice tone="success" message="Your exact coverage response was confirmed. Current published assignments are shown below."/>:null}
    <TemporalField label="Teaching date" mode="date" value={date} disabled={write.busy} onChange={value=>selectDate(value)}/><View style={{flexDirection:'row',gap:8,flexWrap:'wrap'}}><ControlButton title="Previous day" disabled={write.busy} onPress={()=>selectDate(nativeCalendarShiftDay(date,-1))}/><ControlButton title="Next day" disabled={write.busy} onPress={()=>selectDate(nativeCalendarShiftDay(date,1))}/>{today&&date!==today?<ControlButton title="Today" disabled={write.busy} onPress={()=>selectDate(today)}/>:null}</View>
    <SegmentedControl label="Teaching schedule view" value={view} options={['day','month','year'].map(value=>({value,label:value[0]!.toUpperCase()+value.slice(1)}))} disabled={write.busy} onChange={value=>selectDate(date,value)}/>
    {summary.isError?<Empty title="Teaching overview could not load" message={summary.error.message} onRetry={()=>void summary.refetch()}/>:view==='year'&&summary.data?<Section title="Teaching year">{academicSummaryMonths(summary.data).map(month=><Row key={month.date} title={new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month.date+'T12:00:00Z'))} detail={`${month.periods} periods · ${month.pending} pending · ${month.declined} declined · ${month.cancelled} cancelled`} onPress={()=>selectDate(month.date,'month')}/>)}</Section>:view==='month'&&summary.data?<Section title="Teaching month">{summary.data.days.filter(row=>row.date.slice(0,7)===date.slice(0,7)).map(row=><Row key={row.date} title={row.date} detail={`${row.periods} periods · ${row.classes} classes${row.pending?` · ${row.pending} response needed`:''}${row.declined?` · ${row.declined} declined`:''}${row.cancelled?` · ${row.cancelled} cancelled`:''}`} status={row.date===date?'Selected date':undefined} onPress={()=>selectDate(row.date,'day')}/>)}</Section>:null}
    {q.get('attention_notification_id')&&(!exactDay&&!exactSchedule)?<Notice tone="warning" message="This timetable update no longer matches the exact published source and revision. Review the current teaching schedule."/>:q.get('day_plan_id')||q.get('schedule_id')?<Notice message={exactDay||exactSchedule?'The exact linked published timetable source is shown.':'The linked timetable source is no longer current on this date.'}/>:null}
    {query.isPending?<Loading/>:!day?<Empty title="Teaching schedule unavailable" message={sourceError||query.error?.message} onRetry={()=>void query.refetch()}/>:<>
      {query.isError?<Notice tone="warning" message="The latest schedule could not be refreshed. Your review is kept and responses are paused."/>:null}
      {day.context.is_instructional===false?<Notice tone="warning" message={`Non-instructional date${day.context.label?` · ${day.context.label}`:''}`}/>:null}
      {q.get('coverage')?selected?<CoverageReview key={selected.id} period={selected} day={day} schoolId={schoolId} write={write} disabled={locked} settled={saved===selected.id&&!write.action} onClose={()=>navigate(changed(href,{coverage:''}))}/>:<Empty title="This exact published coverage assignment is unavailable" message="It may have been superseded or assigned to another teacher. A retained response stays available above."/>:null}
      {view!=='year'?<Section title="Published teaching periods">{day.periods.length?day.periods.map(period=>{const session=academicTeachingHref(period,date);return <Row key={period.id} icon="timetable" title={`P${period.period_number} · ${period.title}`} detail={`${period.class_name} · ${period.starts_at.slice(0,5)} – ${period.ends_at.slice(0,5)}${period.room?`\n${period.room}`:''}${period.materials?.length&&!period.cancelled?`\nBring: ${period.materials.join(' · ')}`:''}${period.notice?`\n${period.notice}`:''}${period.owner_name&&period.coverage_status!=='not_required'?`\nCoordinated by ${period.owner_name}`:''}`} status={periodStatus(period)}>
        {academicCoverageAvailable(day,period,user!.id)?<ControlButton title={period.coverage_status==='pending'?'Respond to assignment':'Update response'} kind={period.coverage_status==='pending'?'primary':'secondary'} disabled={locked} onPress={()=>navigate(changed(href,{coverage:period.id,date}))}/>:null}
        {!period.cancelled&&session?<ControlButton title="Open teaching session" disabled={write.busy} onPress={()=>navigate(session)}/>:!period.cancelled&&period.slot_type!=='break'&&['not_required','accepted'].includes(period.coverage_status)&&date<=day.context.today?<ControlButton title="Open class register" disabled={write.busy} onPress={()=>navigate(`/areas/attendance/registers?${new URLSearchParams({class_section_id:period.class_section_id,date})}`)}/>:null}
      </Row>;}):<Empty title="No teaching periods assigned for this date"/>}</Section>:null}
      <Notice message="Published plans and a coverage response describe teaching responsibility. They do not prove attendance or completion."/>
    </>}
  </Page>;
}
function CoverageReview({period,day,schoolId,write,disabled,settled,onClose}:{period:AcademicTeacherPeriod;day:TeacherDay;schoolId:string;write:ReturnType<typeof useNativePendingAction<TeacherDay>>;disabled:boolean;settled:boolean;onClose():void}) {
  const {user}=useSession(),[source]=useState(()=>structuredClone(period)),[status,setStatus]=useState('accepted'),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),running=useRef(false),capture=useOperationContext(JSON.stringify([schoolId,day.date,source.id,source.day_plan_id,source.plan_version]));
  const stale=academicCoverageFingerprint(source)!==academicCoverageFingerprint(period),locked=disabled||busy||stale;
  useScreenExitGuard({blocked:busy||write.busy,dirty:!settled&&!write.action&&(!!note||status!=='accepted'),title:'Leave coverage response?',message:'Your unsent availability response will be discarded.'});
  const save=async()=>{if(locked||settled||running.current)return;running.current=true;setBusy(true);setError('');try{const check=capture(),fresh=academicTeacherDay(await apiFetch<TeacherDay>(academicTeacherRead(schoolId,day.date)),day.date,user!.id);check();const body=academicCoverageBody(source,fresh,user!.id,schoolId,status,note);await write.run({endpoint:`/api/v1/day-plans/periods/${source.id}/respond`,body,serverKey:'idempotency_key',source:{kind:'academic_coverage_response',sourceId:source.id,revision:source.response_revision}});}catch(cause){setError(cause instanceof Error?cause.message:'The response could not be reviewed.');}finally{running.current=false;setBusy(false);}};
  return <Section title={settled?'Coverage response confirmed':'Respond to published assignment'}><ScreenBack title="Back to teaching periods" priority={20} disabled={busy||write.busy} onPress={onClose}/><Facts items={[{label:'Assignment',value:`${source.class_name} · P${source.period_number} · ${source.title}`},{label:'When',value:`${day.date} · ${source.starts_at.slice(0,5)} – ${source.ends_at.slice(0,5)}`}]}/>{!settled?<><Notice message="Confirm your availability for this exact published period. Declining asks campus operations to arrange coverage."/><SegmentedControl label="Availability response" value={status} options={[{value:'accepted',label:'Available · accept'},{value:'declined',label:'Unavailable'}]} disabled={locked} onChange={setStatus}/><Field label={status==='declined'?'Reason unavailable':'Note · optional'} value={note} onChangeText={setNote} multiline maxLength={500} editable={!locked}/>{stale?<Notice tone="warning" message="This response or published assignment changed. Your note is kept; close this review and open the current assignment."/>:null}{error?<Notice tone="danger" message={error}/>:null}<ControlButton title="Save response" kind="primary" disabled={locked||status==='declined'&&!note.trim()} busy={busy||write.busy} onPress={()=>void save()}/></>:null}<ControlButton title="Back to teaching periods" disabled={busy||write.busy} onPress={onClose}/></Section>;
}
