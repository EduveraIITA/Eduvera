// Synthetic, read-only responses for rendering the app2 web export offline.
const day = '2026-12-09';
const at = day + 'T03:30:00Z';
const school = 'sample-campus';
const campus = 'Cedar Grove School';
const learner = 'sample-learner';
const registersPath = '/areas/attendance/registers';
const timetablePath = '/areas/timetable/schedule';
const classes = ['Mathematics', 'Science', 'English'];
const names = {admin:'Meera Kapoor', staff:'Kavita Mehta', parent:'Pooja Sharma', student:'Aarav Sharma'};
const roleNames = {admin:'Principal', staff:'Teacher', parent:'Parent', student:'Student'};
const periods = classes.map((name, index) => ({
  id: 'lesson-' + index, weekday: 3, period_number: index + 1, starts_at: ['09:00','10:00','11:00'][index],
  ends_at: ['09:45','10:45','11:45'][index], display_title:name, room:['Room 12','Science lab','Room 14'][index],
  teacher:{name:['Kavita Mehta','Ira Shah','Dev Singh'][index]}, subject:{name}, materials:[],
}));
const registers = periods.map((p, index) => ({
  id:p.id, occurrence_id:p.id, title:p.display_title + ' · Class 7A', kind:'teaching',
  starts_at:day+'T'+p.starts_at+':00+05:30', ends_at:day+'T'+p.ends_at+':00+05:30',
  time_zone:'Asia/Kolkata',place_label:p.room,state:['draft','submitted','locked'][index],revision:1,
  recorded_count:[12,24,24][index],participant_count:24,can_record:true,can_review:true,
  queue_category:['needs_recording','awaiting_review','completed'][index],source_kind:'activity',entry_mode:'participation',
}));
const thread = '34b12300-e9ad-4001-8efd-000000000001';
const evidence = {id:'registers',title:'Class 7A attendance registers',href:registersPath,capability:'attendance',retrieved_at:at};
const run = {id:'34b12300-e9ad-4001-8efd-000000000002',created_at:at,question:'Which register still needs attendance?',
  answer:'Mathematics for Class 7A is in progress. Attendance has been recorded for 12 of 24 learners. Science is awaiting review.',
  status:'completed',progress:'Completed',provider:'sample',model:'sample',evidence:[evidence],action:null};
function manifest(role) {
  const family = role === 'parent' || role === 'student';
  const relation = role === 'parent' ? 'dependent' : 'self';
  const schedule = family ? timetablePath+'?scope='+relation+'&student_id='+learner : timetablePath;
  const area = (key,label,href,surfaceKey,scopes=[]) => ({
    key,label,href,icon:key,capabilities:[],scopes,surfaces:[{key:surfaceKey,label,href,capabilities:[],scopes}],
  });
  const scope = {kind:relation,id:learner,label:'Aarav Sharma'};
  const current = {
    admin:['Morning attendance','Review registers for the first teaching period.','Open registers',registersPath],
    staff:['Mathematics · Class 7A','Period 1 · Room 12','Open register',registersPath],
    parent:['Aarav’s school day','Class 7A · Mathematics in Room 12','View timetable',schedule],
    student:['Mathematics','Period 1 · Class 7A · Room 12','View timetable',schedule],
  }[role];
  const items = (family ? [
    [role === 'student'?'Science worksheet':'Science museum visit',role === 'student'?'Class 7A · Due tomorrow':'Aarav Sharma · Permission requested',role==='student'?'/areas/assignments':'/areas/events'],
    ['Reading journal','Class 7A · Submitted for review','/areas/assignments'],
  ] : [
    ['Mathematics register','Class 7A · 12 of 24 learners recorded',registersPath],
    ['Review science attendance','Class 7A · 24 learners recorded',registersPath],
  ]).map(([title,detail,href],i)=>({id:'sample-work-'+i,kind:'task',urgency:'normal',direction:family&&i===1?'waiting':'needs_me',title,detail,href,action_label:family?'View details':'View register'}));
  const needs = items.filter(i=>i.direction==='needs_me').length;
  return {
    revision:'sample-1',generated_at:at,context:{actor_user_id:'sample-'+role,institution_id:school,institution_label:campus,
      time_zone:'Asia/Kolkata',scope_label:roleNames[role]+' · '+names[role],date_label:'Wednesday, 9 December',environment:{kind:'live',namespace_id:'live:'+school}},
    freshness:{state:'current',as_of:'9:00 am',source_revision:'sample-1'},
    today:{now:[{id:'now',title:current[0],detail:current[1],action_label:current[2],href:current[3],time_label:'9:00 – 9:45 am',source_label:'Published timetable · Class 7A'}],
      next:periods.slice(1).map(p=>({id:p.id,title:p.display_title,detail:'Class 7A · '+p.room,time_label:p.starts_at,href:schedule})),
      attention:{total:needs,overdue:0,due_soon:0}},
    work:{total:items.length,items,counts:{needs_me:needs,waiting:items.length-needs},coverage:'complete'},
    areas:[area('timetable','Timetable',schedule,family?'schedule:'+relation+':'+learner:'schedule',family?[scope]:[]),
      ...(family?[]:[area('attendance','Attendance',registersPath,'registers'),area('insights','Insights','/areas/insights?scope=institution','institution')])],
    more:{setup:[],other:[]},
  };
}
export function sampleResponse(role,url) {
  const p = url.pathname;
  const user = {id:'sample-'+role,username:'sample-'+role,display_name:names[role],role,active_school_id:school,email_verified:true};
  const execution_environment = {mode:'live',institution_id:school,namespace_id:'live:'+school};
  if(p==='/api/v1/auth/session/')return {authenticated:true,user,execution_environment};
  if(p==='/api/v1/auth/me/')return {user,execution_environment,memberships:[{id:'membership-'+role,school_id:school,school_name:campus,role}]};
  if(p==='/api/v1/workspace')return manifest(role);
  if(p==='/api/v1/notifications/')return {unread_count:0,results:[]};
  if(p==='/api/v1/auth/pro-features/')return {enabled:true,preview:true};
  if(p==='/api/v1/agent/status')return {ready:true,local:false,provider:'sample',model:'sample',tools:1,confirmation_required:true,pro_features_enabled:true};
  if(p==='/api/v1/agent/threads')return {threads:[{id:thread,title:'Class 7A attendance',updated_at:at}]};
  if(p==='/api/v1/agent/threads/'+thread)return {id:thread,title:'Class 7A attendance',runs:[run]};
  if(p==='/api/v1/schools/'+school+'/activities/registers') {
    const view=url.searchParams.get('view');
    const filtered=registers.filter(r=>!view || r.queue_category===view);
    return {date:day,page:1,total_pages:1,total:filtered.length,registers:filtered,available_kinds:[],
      counts:{all:3,needs_recording:1,awaiting_review:1,completed:1,upcoming:0,automatic_pending:0,cancelled:0}};
  }
  if(p==='/api/v1/schools/'+school+'/analytics/principal/') {
    const metric = present => ({present,late:0,half_day:0,absent:24-present,excused:0,recorded:24,denominator:24,attended:present,percentage:Math.round(present*100/24)});
    const presentCounts = [22,23,24,22,23];
    const trend = presentCounts.map((present,i)=>({date:'2026-12-0'+(i+1),end:'2026-12-0'+(i+1),...metric(present)}));
    const attended = presentCounts.reduce((total,value)=>total+value,0);
    const summary = {...metric(24),present:attended,absent:120-attended,recorded:120,denominator:120,attended,percentage:95};
    return {portal:'principal',generated_at:at,scope_label:'All classes',classes:[{id:'7a',name:'Class 7A'}],
      selected_class_id:null,term:{id:'term',name:'Autumn term',starts_on:'2026-09-01',ends_on:'2026-12-18',attendance_threshold:75},
      range:{period:'term',from:'2026-09-01',to:day,capped:false},institution:null,assessments:null,registers:null,
      attendance:{...summary,trend,classes:[{id:'7a',name:'Class 7A',...summary}],subjects:[]}};
  }
  if(p==='/api/v1/calendar/days/')return {results:[{id:'wed',date:day,is_instructional:true,label:'Teaching day'}]};
  if(/^\/api\/v1\/screens\/(student|parent)\/timetable\/week\/$/.test(p))return {
    student:{id:learner,user:{display_name:'Aarav Sharma'}},class_name:'Class 7A',mode:'week',selected_date:day,
    days:['Monday','Tuesday','Wednesday','Thursday','Friday'].map((weekday_label,index)=>({weekday:index+1,weekday_label,
      periods:periods.map(period=>({...period,id:period.id+'-'+index,weekday:index+1}))})),
  };
  return undefined;
}
