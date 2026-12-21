import { nativeCalendarDay, nativeCalendarInstantRange } from './native-calendar';

/** The shared read-side contract for the Live campus application. Logical
 * campus routes retain their own query cache, and reconcile only for their
 * declared owning-source changes after the authenticated stream is healthy. */
interface CampusReadPolicy {
  readonly targets: readonly string[];
  readonly transitionFields?: readonly string[];
  readonly workspace?: boolean;
}

const schedule = ['calendar','campus-dates','day-plans','schedule-planning','activities','attendance','people','institution-setup','operating-rules','learning/sessions'];
const identity = ['people','staff','organization','onboarding','institution-setup','institutions'];
const attendance = ['attendance','attendance-registers','attendance-continuity','attendance-model','activities/registers','day-plans','schedule-planning','calendar','operating-rules','people','staff'];
const facilities = ['facilities','facilities/accommodation','resources','institution-setup','campus-assets','people'];
const campusView = ['campus-view','campus-scenes','campus-assets','institution-setup','attendance','activities','calendar','campus-events','facilities','facilities/accommodation','resources','departure','gate','dining'];
const insights = ['attention','attendance','attendance-registers','assessments','academic-reports','teacher-feedback','learning/assignments','fees','staff','people','institution-setup','calendar','campus-events','facilities','resources','dining','departure','restricted-care','governance'];
const attendanceTimes = ['opens_at','closes_at','opens_from','closes_on','due_at','deadline_at','submission_deadline_at','cutoff_at','escalates_at','next_transition_at'];
const eventTimes = ['starts_at','ends_at','opens_at','closes_at','rsvp_deadline_at','payment_due_at','attendance_opens_at','attendance_closes_at','observation_opens_at','observation_closes_at'];
const tripTimes = ['planned_at','planned_departure_at','planned_return_at','expected_return_at','due_at','expires_at','stale_at','location_stale_at','change_cutoff_at'];

/** Most-specific routes precede their owning module. Unknown and explicitly
 * non-campus control routes do not acquire an unsupported delivery contract. */
const policies: ReadonlyArray<readonly [string, CampusReadPolicy]> = [
  ['workspace',{targets:['workspace'],workspace:true}],
  ['notifications',{targets:['notifications','attention']}],
  ['campus-policy-access',{targets:['staff','people','institution-setup','operating-rules']}],
  ['campus-term-windows',{targets:[...schedule,'staff','institution-setup']}],
  ['operating-day',{targets:schedule,transitionFields:eventTimes}],
  ['attention',{targets:['attention','notifications','workspace'],transitionFields:['due_at','expires_at']}],
  ['requests',{targets:['coordination','workspace','people','staff'],transitionFields:['due_at','expires_at']}],
  ['campus-view',{targets:campusView,transitionFields:[...eventTimes,...tripTimes]}],
  ['campus-scenes',{targets:['campus-scenes','campus-assets','institution-setup','resources','campus-view']}],
  ['campus-assets',{targets:['campus-assets','institution-setup','resources']}],
  ['institution-setup',{targets:[...identity,'campus-assets','campus-scenes','operating-rules','resources']}],
  ['institution-profile',{targets:identity}],
  ['institutions',{targets:identity}],
  ['school',{targets:[...identity,'operating-rules','calendar','resources','campus-assets']}],
  ['administration',{targets:[...identity,'operating-rules','calendar','fees','governance','assessment','assessments']}],
  ['operating-rules',{targets:['operating-rules','administration','institution-setup','campus-events','staff']}],
  ['onboarding',{targets:identity}], ['get-started',{targets:identity}],
  ['organization',{targets:identity}], ['people',{targets:[...identity,'learning/assignments','calendar']}],
  ['members',{targets:['people','staff']}], ['roles',{targets:['staff','people','organization']}],
  ['staff',{targets:[...identity,'leave-requests','coordination','calendar'],transitionFields:['starts_at','ends_at','due_at','expires_at']}],
  ['invitations',{targets:['people','staff','onboarding','invitations'],transitionFields:['expires_at']}],
  ['auth/pro-features',{targets:['account-preference']}],
  ['agent',{targets:['assistant','account-preference']}],
  ['students',{targets:[...identity,'attendance','academic-reports','assessment','assessments']}],
  ['catalog',{targets:[...identity,'calendar','schedule-planning','learning/assignments','assessments']}],
  ['rollover',{targets:[...identity,'calendar','schedule-planning','learning/assignments']}],
  ['areas',{targets:[...identity,'calendar','schedule-planning','attendance','learning/assignments']}],
  ['attendance-model',{targets:attendance,transitionFields:attendanceTimes}],
  ['attendance-registers',{targets:attendance,transitionFields:attendanceTimes}],
  ['attendance-continuity',{targets:attendance,transitionFields:attendanceTimes}],
  ['attendance',{targets:attendance,transitionFields:attendanceTimes}],
  ['attendance-records',{targets:attendance,transitionFields:attendanceTimes}],
  ['teacher/attendance',{targets:attendance,transitionFields:attendanceTimes}],
  ['leave-requests',{targets:['leave-requests','staff','people','attendance'],transitionFields:['starts_at','ends_at','due_at','expires_at']}],
  ['photo-attendance',{targets:[...attendance,'photo-attendance','account-preference'],transitionFields:attendanceTimes}],
  ['schedule-planning',{targets:schedule,transitionFields:eventTimes}],
  ['day-plans',{targets:schedule,transitionFields:eventTimes}],
  ['calendar',{targets:[...schedule,'campus-events','assessments','dining'],transitionFields:eventTimes}],
  ['campus-dates',{targets:['calendar','campus-dates','institution-setup']}],
  ['activities',{targets:[...schedule,'activities/registers'],transitionFields:[...eventTimes,...attendanceTimes]}],
  ['campus-events',{targets:['campus-events','operating-rules','people','calendar','fees'],transitionFields:eventTimes}],
  ['assessments',{targets:['assessments','calendar','schedule-planning','people','academic-reports','institution-setup'],transitionFields:[...eventTimes,'cutoff_at','due_at']}],
  ['academic-reports',{targets:['academic-reports','assessments','people','institution-setup','attendance']}],
  ['learning',{targets:['learning/assignments','learning/elective-changes','learning/sessions','people','calendar','schedule-planning','fees'],transitionFields:['starts_at','ends_at','due_at','cutoff_at','submission_deadline_at','next_transition_at']}],
  ['diary',{targets:['diary','homework','learning/sessions','people']}], ['homework',{targets:['homework','diary','learning/sessions','people'],transitionFields:['due_at']}],
  ['teacher-feedback',{targets:['teacher-feedback','people','staff','calendar'],transitionFields:['closes_at','due_at']}],
  ['facilities/accommodation',{targets:facilities,transitionFields:['starts_at','ends_at','move_in_at','move_out_at','due_at','expires_at']}],
  ['facilities',{targets:facilities,transitionFields:['due_at','scheduled_at','expires_at']}],
  ['resources',{targets:['resources','institution-setup','campus-assets','people'],transitionFields:['due_at','return_due_at','expires_at']}],
  ['dining',{targets:['dining','people','facilities/accommodation','departure','calendar'],transitionFields:['opens_at','closes_at','starts_at','ends_at','cutoff_at']}],
  ['gate',{targets:['gate','visits','people','departure','resources','facilities/accommodation'],transitionFields:tripTimes}],
  ['visits',{targets:['visits','gate','people','departure'],transitionFields:tripTimes}],
  ['departure',{targets:['departure','transport','gate','people','facilities/accommodation','operating-rules'],transitionFields:tripTimes}],
  ['fees',{targets:['fees','learning/elective-changes','people','governance'],transitionFields:['due_at','expires_at','cutoff_at']}],
  ['governance',{targets:['governance','fees','people','staff','organization'],transitionFields:['due_at','expires_at','effective_at']}],
  ['restricted-care',{targets:['restricted-care','people','staff','organization'],transitionFields:['due_at','expires_at']}],
  ['notices',{targets:['notices','people','organization','staff'],transitionFields:['due_at','expires_at','acknowledge_by']}],
  ['chat',{targets:['chat','people','staff','operating-rules','governance'],transitionFields:['editable_until']}],
  ['coordination',{targets:['coordination','workspace','people','staff'],transitionFields:['due_at','expires_at']}],
  ['analytics',{targets:insights}], ['principal-insights',{targets:insights}], ['insights',{targets:insights}],
  ['principal',{targets:[...insights,...schedule,...identity]}],
  ['screens',{targets:[...insights,...schedule,...identity,'leave-requests','diary','homework','workspace']}],
];

export function campusReadPath(path: string, schoolId: string | null | undefined): string | null {
  if (!path.startsWith('/api/v1/')) return null;
  let route = path.slice('/api/v1/'.length).split('?')[0]!.replace(/\/+$/, '');
  if (route.startsWith('schools/')) {
    const [,owner,...rest] = route.split('/');
    if (!schoolId || owner !== schoolId) return null;
    route = rest.join('/');
  }
  return route;
}

export function campusReadPolicy(path: string | null, schoolId: string | null | undefined): CampusReadPolicy | null {
  if (!path) return null;
  const route = campusReadPath(path,schoolId);
  if (!route) return null;
  // Payment verification is an external-provider receipt protocol, not campus
  // polling. The checkout controller already owns its exact pending receipt.
  // Account/security, company control, provider jobs and Simulation do not use
  // a campus-scoped subscription to establish authority.
  return policies.find(([prefix])=>route===prefix||route.startsWith(`${prefix}/`))?.[1]??null;
}

export function campusReadDependsOn(path: string,schoolId:string,targets:ReadonlySet<string>):boolean {
  return campusReadPolicy(path,schoolId)?.targets.some(target=>targets.has(target))??false;
}

const temporalKeys = ['next_known_transition_at','next_transition_at'];
let serverOffsetMs=0;
/** Date is a server hint for scheduling only. Authorization still belongs to
 * the normal owner read or command. A skewed handset does not decide the
 * opening, closing or expiry of campus operations. */
export function observeCampusServerClock(date:string|null,receivedAt=Date.now()):void {
  if(!date)return;
  const parsed=Date.parse(date);
  if(Number.isFinite(parsed))serverOffsetMs=parsed-receivedAt;
}

/** Time passing is a distinct source. Only documented, domain-specific
 * boundary fields can schedule a one-shot reconciliation. Commands continue
 * to confirm authority against their owning server at the boundary. */
export function campusReadTransition(data:unknown,policy:CampusReadPolicy,receivedAt:number,now=Date.now()):number|false {
  if(!data||typeof data!=='object'||!Number.isFinite(receivedAt)||receivedAt<=0)return false;
  const record=data as Record<string,unknown>;
  const clock=typeof record.generated_at==='string'?Date.parse(record.generated_at):receivedAt+serverOffsetMs;
  const serverAt=Number.isFinite(clock)?clock:receivedAt;
  const explicit=typeof record.next_known_transition_at==='string'?Date.parse(record.next_known_transition_at):NaN;
  if(policy.workspace)return Number.isFinite(explicit)&&explicit>serverAt?Math.max(1000,receivedAt+explicit-serverAt-now):false;
  const fields=new Set([...temporalKeys,...(policy.transitionFields??[])]);
  let nearest=Number.POSITIVE_INFINITY;
  const scan=(value:unknown,depth:number)=>{
    if(depth>8||!value||typeof value!=='object')return;
    if(Array.isArray(value)){for(const item of value)scan(item,depth+1);return;}
    for(const [key,item] of Object.entries(value)) {
      if(fields.has(key)&&typeof item==='string'&&item.includes('T')) {
        const at=Date.parse(item);
        if(Number.isFinite(at)&&at>serverAt)nearest=Math.min(nearest,at);
      } else if(item&&typeof item==='object')scan(item,depth+1);
    }
  };
  scan(data,0);
  // Current civil-day views change at the owning campus midnight, even with
  // no new source write. An explicitly selected historical date remains stable.
  const date=record.operational_date??record.local_date;
  if(typeof date==='string'&&typeof record.timezone==='string') {
    try {
      if(nativeCalendarDay(serverAt,record.timezone)===date) {
        const next=Date.parse(nativeCalendarInstantRange(date,date,record.timezone).to)+1;
        if(next>serverAt)nearest=Math.min(nearest,next);
      }
    } catch { /* Invalid timezone is handled by the owner read contract. */ }
  }
  return Number.isFinite(nearest)?Math.max(1000,receivedAt+nearest-serverAt-now):false;
}

export function campusReadInterval(input:{path:string|null;schoolId:string|null|undefined;live:boolean;healthy:boolean;status:'pending'|'error'|'success';data:unknown;receivedAt:number;fallback:number|false;now?:number}):number|false {
  const {path,schoolId,live,healthy,status,data,receivedAt,fallback,now}=input;
  if(status==='error'||fallback===false)return false;
  const policy=campusReadPolicy(path,schoolId);
  if(!policy||!live||status!=='success')return fallback;
  // A partial Workspace snapshot has explicitly incomplete owner coverage.
  // Continue bounded recovery until the complete source is visible again.
  if(policy.workspace&&(!data||typeof data!=='object'||typeof (data as Record<string,unknown>).next_known_transition_at!=='string'))return fallback;
  const transition=campusReadTransition(data,policy,receivedAt,now);
  return healthy?transition:transition===false?fallback:Math.min(fallback,transition);
}
