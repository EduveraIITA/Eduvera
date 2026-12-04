import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import * as day from '../day-plans/contracts.js';
import * as schedule from '../schedule-planning/contracts.js';
import * as event from '../campus-events/contracts.js';
import * as operations from '../operations/schemas.js';
import { cycleInput, assessmentInput, resultsInput, actionInput } from '../assessments/assessments.service.js';
import { schemeInput, subjectPlanInput, revisionInput, generateInput, commentInput, reportBatchActionInput } from '../academic-reports/academic-reports.service.js';
import {
  coveragePolicyInput,
  decideLeaveInput,
  policyInput,
  profileInput,
  requestLeaveInput,
  withdrawLeaveInput,
} from '../staff-operations/staff-operations.service.js';
import { feeRequestSchema, feeDecisionSchema } from '../operations/fee-review.service.js';
import { createSchema as followupInput } from '../coordination/coordination.service.js';
import type { ToolDefinition } from './providers.js';
import { ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import { studentAttendanceInput, studentAttendanceSearch } from '../attendance/student-attendance.js';
import { domainStarters, intentDomains, routingWords } from './tool-routing.js';
import { schoolDate } from './references.js';
import { recordRevision } from './revisions.js';
import { principalReportInput, principalReviewInput } from '../analytics/agent-report-contracts.js';
import { chartChoice } from './charts.js';
import { principalHomeSummarySchema } from '../school/principal-home-summary.js';
import { capabilityManifest, humanOnly, modelToolDescription, monitored, observed, reviewed, type CapabilityContract } from './capability-contract.js';
import {feeModelProjection} from './fee-projection.js';
import { messageConversationsHref } from '../chat/chat-links.js';
import {
  assessmentResultsHref,
  assessmentWorkHref,
  eventWorkHref,
  relationshipEventHref,
  type RelationshipScope,
} from '../workspace/canonical-application-links.js';

import { createCampusWorkspaceInput } from '../institution-onboarding/institution-onboarding.service.js';
import { assignmentSourceSchema } from '../learning/assignment-source-projection.js';
import { assistantLearnerDraft, assistantAssignmentSubmit } from '../learning/learning-assignment.contracts.js';
import { assignmentWorkBasis, ASSIGNMENT_WORK_READ, assignmentDraftCapability, assignmentSubmitCapability } from './assignment-work.js';
import { campusDatePublicationCapabilities } from './campus-date-publication.js';
import { resourceLoanQuestionCapabilities } from './resource-loan-question.js';
import { accommodationOfferCapabilities } from './accommodation-offer.js';
import { academicParityCapabilities } from './academic-parity-catalogue.js';
import { peopleParityCapabilities } from './people-parity-catalogue.js';
import { financeParityCapabilities } from './finance-parity-catalogue.js';
import { financeCorrectionCapabilities } from './finance-correction-catalogue.js';
import { operationsParityCapabilities } from './operations-parity-catalogue.js';
import { communicationsParityCapabilities } from './communications-parity-catalogue.js';
import { assignmentParityCapabilities } from './assignment-parity-catalogue.js';
import { attendanceParityCapabilities } from './attendance-parity-catalogue.js';
import { diningParityCapabilities } from './dining-parity-catalogue.js';
import { enrollmentParityCapabilities } from './enrollment-parity-catalogue.js';
import { resultsReportsParityCapabilities } from './results-reports-parity-catalogue.js';
import { visitPlanningCapabilities } from './visit-planning-capabilities.js';
import { projectAssignedDeparture, projectFamilyDeparture, projectManagedDeparture, projectManagedTrip } from './departure-parity-projections.js';
import type { AssistantInputForm } from './assistant-input-definitions.js';

export type Portal = 'principal' | 'teacher' | 'parent' | 'student';
export interface AgentScope {
  userId:string; schoolId:string; portal:Portal; studentId:string|null; permissions:string[]; timezone:string;
  proFeaturesEnabled?:boolean;
  institutionPermissions?: readonly string[];
  userDisplayName?:string;
  accountRole?:string;
  schoolName?:string;
  studentDisplayName?:string|null;
}
export interface ApiCommand { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; query?: Record<string, unknown>; body?: unknown }
export interface Capability {
  name: string; title: string; domain: string; description: string; portals: Portal[];
  permission?: string; kind: 'read' | 'write' | 'handoff'; schema: z.ZodObject;
  permissionScope?: 'institution';
  contract: CapabilityContract;
  toolSchema?: z.ZodObject;
  parseArguments?: (value: unknown) => Record<string, unknown>;
  modelProjection?: (value: any, input?: Record<string,unknown>) => unknown;
  sourceProjection?: (raw: unknown, input: Record<string,unknown>, scope: AgentScope) => unknown;
  receiptProjection?: (raw: unknown, input: Record<string,unknown>, scope: AgentScope, actionId: string) => unknown;
  recoverEffect?: {
    read: string;
    input: (reviewed: Record<string,unknown>, actionId: string) => Record<string,unknown>;
    bind: (receipt: unknown, reviewed: Record<string,unknown>, currentSource: unknown) => Record<string,unknown> | undefined;
  };
  historySourceSchema?: z.ZodType;
  historySourceInput?: (input: Record<string, unknown>, retained: unknown) => unknown;
  historySourceMatches?: (saved: unknown, current: unknown) => boolean;
  discoveryHidden?: boolean;
  recordArguments?: (input: Record<string, unknown>) => unknown;
  observationSafety?: 'verified_read';
  inputForm?: AssistantInputForm;
  prepare?: { read: string; input: (arguments_: any, scope: AgentScope) => Record<string,unknown>; bind: (arguments_: any, data: any, scope: AgentScope) => Record<string,unknown> };
  bindInput?: (input: any, basis: unknown) => Record<string,unknown>;
  request?: (input: any, scope: AgentScope, commandId?: string) => ApiCommand;
  screen: (input: any, scope: AgentScope, result?: unknown, basis?: unknown) => string;
  // IDs must come from an authorized read, not a name guessed by a model.
  fresh?: boolean;
}
const all: Portal[] = ['principal', 'teacher', 'parent', 'student'];
const staff: Portal[] = ['principal', 'teacher'];
const family: Portal[] = ['parent', 'student'];
const uuid = z.string().uuid();
const date = z.iso.date();
const empty = z.object({}).strict();
const dateInput = z.object({ date: date.optional() }).strict();
const idInput = z.object({ id: uuid }).strict();
const calendarBrowseDate = date.refine(value => value >= '1900-01-01' && value <= '2200-12-31');
const schoolPath = (s: AgentScope, path: string) => `/schools/${s.schoolId}/${path}`;
const familyQuery = (s: AgentScope) => s.studentId ? { student_id: s.studentId } : {};
export function screenPath(scope: AgentScope, page: string, query: Record<string, unknown> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...query, ...(scope.portal === 'parent' ? familyQuery(scope) : {}) })) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  return `/${scope.portal}${page ? `/${page}` : ''}${params.size ? `?${params.toString()}` : ''}`;
}
/**
 * Analytics still uses a legacy audience discriminator at its API boundary. The
 * destination is always the neutral Insights workspace; its manifest rechecks
 * the contributed relationship or responsibility before rendering any data.
 */
export function insightsScreenPath(scope: AgentScope, topic = '', query: Record<string, unknown> = {}) {
  const params = new URLSearchParams();
  const relationship = relationshipScope(scope);
  params.set('scope', relationship ?? (scope.portal === 'principal' ? 'institution' : 'assigned'));
  if (relationship && scope.studentId) params.set('student_id', scope.studentId);
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value !== '') params.set(key, value);
    else if (typeof value === 'number' || typeof value === 'boolean') params.set(key, String(value));
  }
  return `/areas/insights${topic ? `/${topic}` : ''}?${params.toString()}`;
}
function messageScreenPath(scope: AgentScope, conversationId?: string | null) {
  const relationshipScope = scope.studentId && (scope.portal === 'parent' || scope.portal === 'student')
    ? (scope.portal === 'parent' ? 'dependent' : 'self')
    : null;
  return messageConversationsHref({
    ...(conversationId ? { conversationId } : {}),
    relationshipScope,
    studentId: relationshipScope ? scope.studentId : null,
  });
}
function relationshipScope(scope: AgentScope): RelationshipScope | null {
  if (!scope.studentId) return null;
  if (scope.portal === 'parent') return 'dependent';
  if (scope.portal === 'student') return 'self';
  return null;
}
function assessmentScreenPath(scope: AgentScope, assessmentId?: string | null) {
  const relationship = relationshipScope(scope);
  if (relationship && scope.studentId) {
    return assessmentResultsHref(relationship, scope.studentId, [['assessment_id', assessmentId]]);
  }
  const surface = scope.accountRole === 'admin' || scope.permissions.includes('assessments.moderate')
    ? 'manage'
    : 'assigned';
  return assessmentWorkHref(surface, assessmentId);
}
function eventScreenPath(scope: AgentScope, eventId?: string | null) {
  const relationship = relationshipScope(scope);
  if (relationship && scope.studentId) return relationshipEventHref(relationship, scope.studentId, eventId);
  const surface = scope.accountRole === 'admin' || scope.permissions.includes('events.manage')
    ? 'manage'
    : 'assigned';
  return eventWorkHref(surface, eventId);
}
function departureScreenPath(scope: AgentScope, tripId?: string | null, query: Record<string, unknown> = {}) {
  const params = new URLSearchParams();
  const relationship = relationshipScope(scope);
  if (relationship) params.set('scope', relationship);
  if (relationship && scope.studentId) params.set('student_id', scope.studentId);
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value !== '') params.set(key, value);
    else if (typeof value === 'number' || typeof value === 'boolean') params.set(key, String(value));
  }
  const base = relationship
    ? '/areas/departure/plan'
    : scope.accountRole === 'admin' || scope.permissions.includes('departure.manage')
      ? '/areas/departure/manage'
      : '/areas/departure/operate';
  const path = tripId && base.endsWith('/manage')
    ? `${base}/journeys/${encodeURIComponent(tripId)}`
    : tripId && base.endsWith('/operate')
      ? `${base}/${encodeURIComponent(tripId)}`
      : base;
  return `${path}${params.size ? `?${params.toString()}` : ''}`;
}
const catalogue: Capability[] = [];
const retainedCapabilities: Capability[] = [];
export const RETIRED_REPORT_RELEASE_ACTIONS = ['submit_report_cards','approve_report_cards','return_report_cards'] as const;
export const RETIRED_LEARNER_INTAKE_ACTION = 'create_student';
function read(name: string, title: string, domain: string, portals: Portal[], schema: z.ZodObject, path: string | ((i: any, s: AgentScope) => string), page: string | ((i: any, s: AgentScope) => string), query: (i: any, s: AgentScope) => Record<string, unknown> = i => i, permission?: string) {
  catalogue.push({ name, title, domain, description: title, portals, kind: 'read', schema, contract:observed(`Reads ${title.toLowerCase()} without changing school records.`), ...(permission ? { permission } : {}),
    request: (i, s) => ({ method: 'GET', path: typeof path === 'function' ? path(i, s) : path, query: query(i, s) }),
    screen: (i, s) => typeof page === 'function' ? page(i, s) : screenPath(s, page, i.date ? { date: i.date } : {}),
  });
}
/** Register an owning read reviewed for absence of product effects. */
function verifiedRead(...args: Parameters<typeof read>) {
  read(...args);
  catalogue.at(-1)!.observationSafety = 'verified_read';
}
function write(name: string, title: string, domain: string, portals: Portal[], bodySchema: z.ZodType, path: string | ((i: any, s: AgentScope) => string), page: string | ((i: any, s: AgentScope) => string), options: { method?: ApiCommand['method']; id?: boolean; scoped?: boolean; student?: boolean; permission?: string; contract?:CapabilityContract } = {}) {
  // Hide session scope and server-generated idempotency from model-written fields.
  const json = z.toJSONSchema(bodySchema, { io: 'input', unrepresentable: 'any' }) as any;
  const shape = bodySchema instanceof z.ZodObject ? bodySchema.shape : {};
  const publicShape = Object.fromEntries(Object.entries(shape).filter(([key]) => !['school_id', 'student_id', 'idempotency_key', 'command_id', 'client_id', 'request_id'].includes(key) || (key === 'student_id' && !options.student)));
  if (name==='save_repeating_timetable') publicShape.periods=z.array(z.object({...schedule.period.shape,id:uuid.optional()}).strict()).max(168);
  const body = z.object(publicShape).strict();
  const serverRevision=options.id && !!publicShape.expected_revision && name!=='report_comment';
  const toolShape={...publicShape};
  if(serverRevision)delete toolShape.expected_revision;
  const schema = z.object({ ...(options.id ? { id: uuid } : {}), body, basis_id: uuid }).strict();
  const toolSchema = z.object({ ...(options.id ? { record_id: uuid.describe('The target record id from an authorized read.') } : {}), ...toolShape }).strict();
  catalogue.push({ name, title, domain, portals, kind: 'write', schema, toolSchema, contract:options.contract??reviewed(`Changes school data by performing: ${title.toLowerCase()}.`),
    ...(serverRevision?{bindInput:(input:any,basis:unknown)=>({...input,body:{...input.body,expected_revision:recordRevision(basis,input.id)}})}:{}),
    parseArguments: value => {
      const parsed = toolSchema.parse(value);
      const { record_id, ...fields } = parsed;
      return { ...(options.id ? { id: record_id } : {}), body: fields };
    }, description: `${title}. Returns the app's result or a review of the requested change.`, ...(options.permission ? { permission: options.permission } : {}),
    request: (i, s, commandId) => {
      const data = { ...i.body, ...(options.scoped || json.properties?.school_id ? { school_id: s.schoolId } : {}), ...(options.student && json.properties?.student_id ? familyQuery(s) : {}),
        ...(json.properties?.idempotency_key ? { idempotency_key: commandId } : {}),
        ...(json.properties?.command_id ? { command_id: commandId } : {}),
        ...(json.properties?.request_id ? { request_id: commandId } : {}) };
      if (name==='save_repeating_timetable') data.periods=data.periods.map((period:any,index:number)=>{
        const digest=createHash('sha256').update(`${commandId??''}:${index}`).digest('hex');
        return {...period,id:period.id??`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`};
      });
      // Run the original domain contract, including refinements, before proposing.
      const validated = bodySchema.parse(data) as Record<string, unknown>;
      return { method: options.method ?? 'POST', path: typeof path === 'function' ? path(i, s) : path, body: { ...validated,
        ...(options.student ? familyQuery(s) : {}), ...(name === 'send_message' ? { client_id: commandId } : {}),
        ...(name === 'add_diary_note' && commandId ? { command: { command_id: commandId, note_id: commandId,
          ...(i.note_source_revision ? { expected_note_source_revision: i.note_source_revision } : {}) } } : {}) } };
    }, screen: (i, s) => typeof page === 'function' ? page(i, s) : screenPath(s, page),
  });
}

// Authorized screen projections, not unrestricted database searches.
verifiedRead('principal_overview', 'Campus attendance and timetable overview', 'overview', ['principal'],
  z.strictObject({ date: z.iso.date().optional() }), '/screens/principal/home', '', input => ({ ...input, projection_only: '1' }));
const principalOverview = catalogue.at(-1)!;
principalOverview.description = 'Summarize the school-local day (or a specified date). Attendance counts cover classes where attendance is due. Timetable counts cover the academic classes in the overview. Zero counts do not imply there are no other campus events, visits or activities.';
principalOverview.historySourceSchema = principalHomeSummarySchema;
principalOverview.historySourceInput = (input, retained) => ({ date: input.date ?? principalHomeSummarySchema.parse(retained).date });
principalOverview.sourceProjection = (raw, input, scope) => {
  const summary = principalHomeSummarySchema.parse(raw);
  if (summary.school_id !== scope.schoolId || (input.date !== undefined && summary.date !== input.date)) {
    throw new ConflictException('The overview could not be verified for the selected campus and date.');
  }
  return summary;
};
principalOverview.historySourceMatches = (saved, current) => {
  const previous = principalHomeSummarySchema.safeParse(saved), fresh = principalHomeSummarySchema.safeParse(current);
  return previous.success && fresh.success && previous.data.school_id === fresh.data.school_id && previous.data.date === fresh.data.date;
};
for (const portal of all.filter(portal => portal !== 'principal')) {
  read(`${portal}_overview`, `My overview for ${portal}`, 'overview', [portal], dateInput, `/screens/${portal}/home`, portal === 'parent' ? 'home' : '', (i, s) => ({ ...i, ...familyQuery(s) }), portal === 'teacher' ? 'timetable.view' : undefined);
}
read('my_attendance', 'Recorded attendance, minimum, and subject attendance', 'attendance', family, empty, (_, s) => `/screens/${s.portal}/attendance`, 'attendance', (_, s) => familyQuery(s));
read('subject_attendance', 'Attendance by subject', 'attendance', family, empty, '/students/attendance/subjects', 'attendance', (_, s) => familyQuery(s));
read('class_registers', 'Classes, class IDs and attendance submission status for a date', 'attendance', staff, dateInput, '/areas/people/classes', i => `/areas/people/classes${i.date ? `?date=${encodeURIComponent(i.date)}` : ''}`, i=>i, 'attendance.view');
read('attendance_register', 'Class attendance register, roster and current revision; find the class in class_registers first', 'attendance', staff, z.object({ date: date.optional(), class_section_id: uuid }).strict(), '/screens/teacher/attendance', i => `/areas/attendance/registers?class_section_id=${encodeURIComponent(i.class_section_id)}${i.date ? `&date=${encodeURIComponent(i.date)}` : ''}`, i => i, 'attendance.view');
read('student_attendance', 'Find one student by name or admission number and check their attendance for a date. Omit date for today. Returns choices if ambiguous.', 'attendance', staff, studentAttendanceSearch, '/teacher/attendance/student', 'attendance', i=>i, 'attendance.view');
catalogue.find(cap=>cap.name==='student_attendance')!.title='Student attendance';
write('record_student_attendance', 'Record one student’s attendance', 'attendance', staff, studentAttendanceInput, '/teacher/attendance/student', 'attendance', { permission:'attendance.record' });
const singleAttendance = catalogue.find(cap=>cap.name==='record_student_attendance')!;
singleAttendance.toolSchema = studentAttendanceSearch.extend({
  status: studentAttendanceInput.shape.status,
  reason: studentAttendanceInput.shape.reason,
  remarks: studentAttendanceInput.shape.remarks,
});
singleAttendance.description = 'Record or correct attendance for one student. Resolve pronouns from the conversation into their name, admission number or known ID. Use YYYY-MM-DD for the requested school-local date; omit only for today. The app looks up the current record and class, preserves other students and opens a review. For a correction, copy the reason from the user’s words. Does not submit the class register.';
singleAttendance.parseArguments = value => singleAttendance.toolSchema!.parse(value);
singleAttendance.prepare = {
  read:'student_attendance',
  input:(args,scope)=>({ student:args.student, date:args.date??schoolDate(scope.timezone), ...(args.class_name?{class_name:args.class_name}:{}) }),
  bind:(args,data)=>{
    if (!data.selected || data.matches.length!==1 || data.has_more) throw new BadRequestException(data.matches?.length ? 'Multiple students match. Ask the user to choose a name and class before preparing attendance.' : 'No matching student is available in your classes on this date. Check the name, class and date.');
    const { student, register, availability }=data.selected;
    if (!availability.can_mark) throw new BadRequestException(availability.reason || 'Attendance is not open for this date.');
    if (register.state==='locked') throw new BadRequestException('This register is locked. An authorized principal must reopen it in Attendance before corrections.');
    const changed = student.status !== args.status || (args.remarks!==undefined && args.remarks!==student.remarks);
    if (!changed) throw new BadRequestException(`${student.name} is already marked ${args.status} for ${data.date}. Nothing needs changing.`);
    if (student.status && !args.reason) throw new BadRequestException(`${student.name} is already marked ${student.status}. Ask the user for a correction reason; do not invent one.`);
    return { body: { student_id:student.id, class_section_id:data.selected.class.id, date:data.date,
      expected_revision:register.revision, status:args.status,
      ...(args.reason?{reason:args.reason}:{}), ...(args.remarks!==undefined?{remarks:args.remarks}:{}) } };
  },
};
read('class_updates', 'Recent notes, comments and changes for assigned classes', 'attendance', staff, dateInput, '/areas/people/classes/updates', i => `/areas/people/classes${i.date ? `?date=${encodeURIComponent(i.date)}` : ''}`, i => i, 'attendance.view');
read('register_history', 'Attendance register change history', 'attendance', staff, z.object({ id: uuid, date }).strict(), i => `/attendance-registers/${i.id}/history`, 'attendance', i => ({ date: i.date }), 'attendance.view');
write('record_attendance', 'Submit class attendance', 'attendance', staff, z.object({ class_section_id: uuid, date, expected_revision: z.number().int().min(0), reason: z.string().min(3).max(500).optional(), records: z.array(z.object({ student_id: uuid, status: z.enum(['present','absent','late','excused','half_day']), remarks: z.string().max(500).optional() }).strict()).min(1).max(100) }), '/teacher/attendance/bulk', 'attendance', { permission: 'attendance.record' });
catalogue.find(cap=>cap.name==='record_attendance')!.description='Prepare a whole-class attendance register only when the current user message explicitly supplies the class-wide observation and every status. Never reuse prior rejected requests or invent missing statuses. Creates a preview, not a completed action.';
verifiedRead('scheduled_activities', 'Published activities visible on the staff timetable for a date. Use for the daily schedule and to find the occurrence for attendance.', 'timetable', staff, z.object({date,page:z.number().int().positive().optional()}).strict(),
  (_,s)=>schoolPath(s,'activities/occurrences'), i=>`/areas/timetable/schedule?date=${i.date}`,
  i=>({from:i.date,until:i.date,state:'expected',page:String(i.page??1),page_size:'25',projection_only:'1'}));
verifiedRead('activity_attendees', 'Recorded attendance for an activity. Use the occurrence id from scheduled_activities. A scheduled participant alone does not establish attendance.', 'attendance', staff,
  z.object({occurrence_id:uuid}).strict(), (i,s)=>schoolPath(s,`activities/registers/for-occurrence/${i.occurrence_id}`),
  i=>`/areas/attendance/registers?occurrence_id=${i.occurrence_id}`, ()=>({view:'recorded'}));
verifiedRead('workspace_attendance_registers', 'Current attendance register queue', 'attendance', staff,
  z.object({date, page:z.number().int().min(1).max(100000).optional(), search:z.string().max(120).optional(),
    view:z.enum(['all','needs_recording','awaiting_review','automatic_pending','upcoming','completed','cancelled']).optional(),
    kind:z.string().max(60).optional()}).strict(),
  (_,scope)=>schoolPath(scope,'activities/registers'),
  input=>`/areas/attendance/registers?date=${input.date}`,
  input=>({ ...input, page_size:'8', projection_only:'1' }));
catalogue.at(-1)!.discoveryHidden = true;
const repairQueueInput = z.object({
  view:z.enum(['mine','all']).optional(), state:z.enum(['open','closed','all']).optional(),
  page:z.number().int().min(1).max(100000).optional(), search:z.string().max(80).optional(), repair_id:uuid.optional(),
}).strict();
verifiedRead('workspace_facilities_repairs', 'Current facilities repair workspace', 'facilities', all,repairQueueInput,
  (input,scope)=>schoolPath(scope,input.repair_id ? `facilities/repairs/${input.repair_id}` : 'facilities/workspace'),
  input=>input.repair_id ? `/areas/facilities?repair_id=${input.repair_id}` : '/areas/facilities',
  input=>input.repair_id ? {} : { view:input.view, state:input.state, page:input.page, search:input.search });
catalogue.at(-1)!.discoveryHidden = true;
export const facilitiesReportRoute = z.object({ configured:z.boolean(), revision:z.number().int().nonnegative(),
  handler:z.object({id:uuid,label:z.string().max(180)}).nullable() });
verifiedRead('facilities_report_route','Current repair reporting route and responsible person','facilities',all,empty,
  (_,s)=>schoolPath(s,'facilities/settings'),()=>'/areas/facilities',()=>({}));
catalogue.at(-1)!.discoveryHidden = true;
const repairReportDetails = z.object({ location_note:z.string().trim().min(3).max(300),
  problem:z.string().trim().min(3).max(2000) }).strict();
const repairReportArguments = z.object({ body:repairReportDetails.extend({
  expected_intake_revision:z.number().int().positive() }),basis_id:uuid }).strict();
catalogue.push({
  name:'report_repair',title:'Send a repair report',domain:'facilities',portals:all,kind:'write',
  description:'Prepare an exact repair report from the current signed-in reporter. Ask for the problem and location if missing. The selected campus reporting route and named handler are checked before the required review.',
  schema:repairReportArguments,toolSchema:repairReportDetails,
  inputForm:{id:'facilities.repair-report',revision:1,title:'Repair report details',purpose:'task_details',fields:[
    {id:'location_note',label:'Where is the issue?',kind:'text',required:true,min_length:3,max_length:300},
    {id:'problem',label:'What needs repair?',kind:'long_text',required:true,min_length:3,max_length:2000},
  ]},
  contract:reviewed('Sends the exact issue and location to the current campus repair handler.'),
  parseArguments:value=>({body:repairReportDetails.parse(value)}),
  prepare:{read:'facilities_report_route',input:()=>({}),bind:(args:{body:Record<string,unknown>},raw)=>{
    const settings=facilitiesReportRoute.parse(raw);
    if (!settings.configured || !settings.handler || settings.revision<1) {
      throw new ConflictException('The campus needs to choose who receives repair reports before a report can be sent.');
    }
    return {body:{...args.body,expected_intake_revision:settings.revision}};
  }},
  request:(input,scope,commandId)=>{
    const {body}=repairReportArguments.parse(input);
    if (!commandId) throw new BadRequestException('An exact repair report approval is required.');
    return {method:'POST',path:schoolPath(scope,'facilities/repairs'),body:{...body,command_id:uuid.parse(commandId),
      expected_revision:0,space_id:null,holding_id:null,urgent:false,asset_impact:null}};
  },
  screen:()=>'/areas/facilities?action=report',
});
verifiedRead('my_timetable', 'Published timetable for a date', 'timetable', family, dateInput, (_, s) => `/screens/${s.portal}/timetable/day`, 'timetable', (i, s) => ({ ...i, ...familyQuery(s) }));
verifiedRead('teacher_day_plan', 'My teaching schedule and cover assignments for a date', 'timetable', staff, z.object({date}).strict(), '/day-plans/teacher', 'timetable', (i, s) => ({ ...i, school_id: s.schoolId }), 'timetable.view');
verifiedRead('published_campus_dates', 'Published important campus dates and cancellations for a selected month', 'timetable', all,
  z.object({ date: calendarBrowseDate, page: z.number().int().min(1).max(100000).optional() }).strict(),
  (_, scope) => schoolPath(scope, 'campus-dates'), input => `/areas/calendar?date=${input.date}`,
  input => {
    const from = `${input.date.slice(0, 7)}-01`;
    const last = new Date(`${from}T00:00:00Z`);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    return { from, until: last.toISOString().slice(0, 10), page: input.page ?? 1 };
  });
catalogue.at(-1)!.modelProjection = value => {
  const items = Array.isArray(value?.items) ? (value.items as unknown[]).slice(0, 100) : [];
  const fields = z.object({ id: uuid, title: z.string(), starts_on: date, ends_on: date, category_label: z.string(),
    state: z.enum(['published', 'cancelled']), revision: z.number().int().positive(), cancellation_reason: z.string().nullable() });
  return { from: value?.from, until: value?.until, page: value?.page, total_pages: value?.total_pages,
    items: items.flatMap(item => { const parsed = fields.safeParse(item); return parsed.success ? [parsed.data] : []; }) };
};
catalogue.at(-1)!.inputForm = {id:'campus-date.month-filter',revision:1,title:'Calendar month',purpose:'read_parameters',fields:[
  {id:'date',label:'Choose a day in the month',kind:'date',required:true},
]};
catalogue.push(...campusDatePublicationCapabilities);
read('day_plan_options', 'Classes, subjects, staff and day plans for a date', 'timetable', ['principal'], z.object({ date }).strict(), '/day-plans/options', 'timetable', (i,s) => ({ ...i, school_id: s.schoolId }));
read('day_plan_details', 'One day plan, periods and revision', 'timetable', staff, idInput, i => `/day-plans/${i.id}`, 'timetable', (_,s) => ({ school_id: s.schoolId }), 'timetable.view');
write('prepare_day_plan', 'Prepare a draft change for one class and date', 'timetable', ['principal'], day.startSchema, '/day-plans', 'timetable');
write('save_day_plan', 'Save day-plan draft periods', 'timetable', ['principal'], day.saveSchema, i => `/day-plans/${i.id}/save`, 'timetable', { id: true });
for (const action of ['publish', 'discard'] as const) write(`${action}_day_plan`, `${action === 'publish' ? 'Publish' : 'Discard'} day-plan draft`, 'timetable', ['principal'], day.actionSchema, i => `/day-plans/${i.id}/${action}`, 'timetable', { id: true });
write('respond_to_cover', 'Accept or decline my cover assignment', 'timetable', staff, day.responseSchema, i => `/day-plans/periods/${i.id}/respond`, 'timetable', { id: true, permission: 'dayplans.respond' });
read('schedule_settings', 'Academic years, terms and repeating timetables', 'timetable', ['principal'], z.object({ term_id: uuid.optional() }).strict(), '/schedule-planning', (_,s) => screenPath(s, 'timetable', { settings: 'true' }));
write('prepare_academic_year', 'Prepare academic-year terms', 'timetable', ['principal'], schedule.year, '/schedule-planning/years', 'timetable');
write('prepare_repeating_timetable', 'Prepare repeating timetable for a date range', 'timetable', ['principal'], schedule.start, '/schedule-planning/drafts', 'timetable');
write('save_repeating_timetable', 'Save repeating timetable draft', 'timetable', ['principal'], schedule.save, i => `/schedule-planning/${i.id}/save`, 'timetable', { id: true });
for (const action of ['publish','discard'] as const) write(`${action}_repeating_timetable`, `${action} repeating timetable draft`, 'timetable', ['principal'], schedule.action, i => `/schedule-planning/${i.id}/${action}`, 'timetable', { id: true });

verifiedRead('diary', 'Homework, diary notes and acknowledgements', 'diary', family, z.object({ date_from: date.optional(), date_to: date.optional() }).strict(), '/diary', 'diary', (i,s) => ({ ...i, ...familyQuery(s) }));
verifiedRead('workspace_family_diary', 'Current learner Diary and exact published diary detail', 'diary', family,
  z.object({ date: date.optional(), diary_item: uuid.optional() }).strict().refine(input => !!input.date || !!input.diary_item),
  (input, scope) => input.diary_item ? `/diary/${input.diary_item}` : scope.portal === 'parent' ? '/screens/parent/diary' : '/diary',
  (input, scope) => `/areas/messages/diary?${new URLSearchParams({ scope: scope.portal === 'parent' ? 'dependent' : 'self',
    ...(scope.studentId ? { student_id: scope.studentId } : {}), ...(input.date ? { date: input.date } : {}),
    ...(input.diary_item ? { diary_item: input.diary_item } : {}) }).toString()}`,
  (input, scope) => {
    const selected = familyQuery(scope);
    if (input.diary_item) return selected;
    if (scope.portal === 'parent') return { ...selected, date: input.date };
    const noon = Date.parse(`${input.date}T12:00:00Z`);
    const days = 7 * 86_400_000;
    return { ...selected, date_from: new Date(noon - days).toISOString().slice(0, 10), date_to: new Date(noon + days).toISOString().slice(0, 10) };
  });
catalogue.at(-1)!.discoveryHidden = true;
write('complete_homework', 'Mark this homework complete', 'diary', family, empty, i => `/homework/${i.id}/complete`, 'diary', { id: true, student: true, contract:monitored('Changes only this homework completion flag and records a receipt.','reopen_homework') });
write('reopen_homework', 'Mark this homework not yet complete', 'diary', family, empty, i => `/homework/${i.id}/complete`, 'diary', { id: true, student: true, method: 'DELETE', contract:monitored('Changes only this homework completion flag and records a receipt.','complete_homework') });
write('acknowledge_diary', 'Acknowledge this diary item', 'diary', family, empty, i => `/diary/${i.id}/acknowledge`, 'diary', { id: true, student: true });
const diaryNoteRevision = z.string().regex(/^[a-f0-9]{64}$/u);
const diaryNoteTarget = z.object({ id:uuid, title:z.string().min(1).max(240), note_source_revision:diaryNoteRevision });
const diaryNoteHref = (input:{id:string},scope:AgentScope) => `/areas/messages/diary?${new URLSearchParams({
  scope:scope.portal==='parent'?'dependent':'self', ...familyQuery(scope), diary_item:input.id,
}).toString()}`;
verifiedRead('diary_note_target','Current published Diary item for a private note','diary',family,idInput,
  input=>`/diary/${input.id}`,diaryNoteHref,(_,scope)=>familyQuery(scope));
Object.assign(catalogue.at(-1)!, {
  discoveryHidden:true,
  sourceProjection(raw, input) {
    const target=diaryNoteTarget.parse(raw);
    if (target.id!==input.id) throw new ConflictException('The Diary item could not be rechecked.');
    return target;
  },
} satisfies Partial<Capability>);
const privateDiaryNote = z.object({ body:z.string().trim().min(2).max(2000).refine(value=>!/[\p{Cc}\p{Cs}]/u.test(value.replaceAll('\n','').replaceAll('\t',''))) });
write('add_diary_note', 'Send a note about this diary item', 'diary', family, privateDiaryNote,
  i=>`/diary/${i.id}/notes`,diaryNoteHref,{ id:true, student:true });
const noteCapability = catalogue.at(-1)!;
noteCapability.schema = noteCapability.schema.extend({ note_source_revision:diaryNoteRevision.optional() });
noteCapability.recordArguments = input => ({ id:input.id });
noteCapability.prepare = {
  read:'diary_note_target', input:args=>({ id:args.id }),
  bind:(args,raw)=>({ ...args, note_source_revision:diaryNoteTarget.parse(raw).note_source_revision }),
};
verifiedRead('leave_requests', 'Leave requests and current decisions', 'leave', family, z.object({ status: z.string().max(30).optional() }).strict(), '/leave-requests', 'leave', (i,s) => ({ ...i, ...familyQuery(s) }));
read('leave_details', 'Details and permitted actions on a leave request', 'leave', family, idInput, i => `/leave-requests/${i.id}`, 'leave', () => ({}));
write('request_leave', 'Submit a leave request', 'leave', family, z.object({ category: z.enum(['medical','family','travel','personal']), starts_on: date, ends_on: date, reason: z.string().min(5).max(2000) }), '/leave-requests', 'leave', { student: true });
write('withdraw_leave','Withdraw a leave request','leave',family,z.object({note:z.string().max(500).optional()}),i=>`/leave-requests/${i.id}/withdraw`,'leave',{id:true});

read('attendance_followups','Attendance follow-up conversations','followups',['principal','teacher','parent'],z.object({state:z.enum(['open','resolved']).optional()}).strict(),'/coordination/follow-ups',(_,s)=>screenPath(s,s.portal==='principal'?'followups':'attendance'),(i,s)=>({...i,context:s.portal==='parent'?'guardian':'staff',...familyQuery(s)}),'followups.manage');
read('followup_details','Read an attendance follow-up and its revision','followups',['principal','teacher','parent'],idInput,i=>`/coordination/follow-ups/${i.id}`,(_,s)=>screenPath(s,s.portal==='principal'?'followups':'attendance'),(_,s)=>({context:s.portal==='parent'?'guardian':'staff'}),'followups.manage');
write('create_followup','Ask a guardian about a recorded attendance concern','attendance',staff,followupInput,'/coordination/follow-ups',(_,s)=>screenPath(s,s.portal==='principal'?'followups':'attendance'),{permission:'followups.manage'});
write('reply_to_followup','Send a guardian reply to an attendance follow-up','followups',['parent'],z.object({context:z.literal('guardian').default('guardian'),kind:z.literal('guardian_reply').default('guardian_reply'),body:z.string().min(3).max(1000),channel:z.literal('app').default('app'),expected_revision:z.number().int().positive(),idempotency_key:uuid}),i=>`/coordination/follow-ups/${i.id}/entries`,'attendance',{id:true});

catalogue.push(...communicationsParityCapabilities);
write('create_conversation', 'Start a school conversation with the selected recipient', 'messages', all, z.object({ school_id: uuid, recipient_id: uuid, student_id: uuid.optional(), title: z.string().max(180) }), '/chat/conversations', (_,s) => messageScreenPath(s), { student: true, permission: 'messages.send' });
write('edit_message','Edit my own message in a conversation','messages',all,z.object({conversation_id:uuid,body:z.string().trim().min(1).max(4000)}),i=>`/chat/conversations/${i.body.conversation_id}/messages/${i.id}`,(i,s)=>messageScreenPath(s,i.body.conversation_id),{id:true,method:'PATCH',permission:'messages.send'});
write('mark_conversation_read','Mark this conversation read','messages',all,empty,i=>`/chat/conversations/${i.id}/read`,(i,s)=>messageScreenPath(s,i.id),{id:true,permission:'messages.view'});
write('create_message_group','Create a school message group with the specified members','messages',staff,z.object({title:z.string().trim().min(3).max(180),group_type:z.enum(['student_group','parent_group','activity','staff','child_support','announcement']),member_ids:z.array(uuid).min(1).max(200),school_id:uuid,student_id:uuid.optional()}),'/chat/groups',(_,s)=>messageScreenPath(s),{permission:'groups.create'});
verifiedRead('notifications', 'My recent notifications; use next_cursor to read older items', 'notifications', all, z.object({limit:z.number().int().min(1).max(40).default(15),cursor:z.string().max(512).optional()}).strict(), '/notifications', 'notifications', i => i);
write('read_notification', 'Mark notification read', 'notifications', all, empty, i => `/notifications/${i.id}/read`, 'notifications', { id: true });

verifiedRead('virtual_campus_layout', 'Virtual Campus map and campus locations', 'virtual_campus', all, empty,
  (_,scope) => schoolPath(scope,'campus-scenes/'), () => '/more/virtual-campus');
verifiedRead('campus_workspace_capacity', 'Your campus workspaces', 'virtual_campus', all, empty,
  '/onboarding/workspaces/', () => '/more/account/campuses');
write('create_campus_workspace', 'Create a named campus workspace', 'virtual_campus', all, createCampusWorkspaceInput,
  '/onboarding/workspaces/', () => '/more/account/campuses',
  { contract: reviewed('Creates a separate named campus in your account after you approve this exact name.', 'Create campus') });
catalogue.at(-1)!.prepare = {
  read:'campus_workspace_capacity',
  input:()=>({}),
  bind(input,data) {
    const capacity=z.object({count:z.number().int().nonnegative(),limit:z.number().int().nonnegative()}).safeParse(data);
    if (!capacity.success || capacity.data.count>=capacity.data.limit) throw new ForbiddenException('The account has no available campus workspace capacity.');
    return input;
  },
};

verifiedRead('events', 'School events, activities and class tests', 'events', all, z.object({ status: z.enum(['draft','published','cancelled','completed']).optional() }).strict(), '/campus-events', (_,s) => eventScreenPath(s), (i,s) => ({ ...i, school_id: s.schoolId, ...familyQuery(s) }), 'events.view');
read('event_catalogue', 'Options for planning a school event', 'events', staff, empty, '/campus-events/catalog', (_,s) => eventScreenPath(s), (_,s) => ({ school_id: s.schoolId }), 'events.view');
verifiedRead('event_details', 'Event details, sessions, participation and revision', 'events', all, idInput, i => `/campus-events/${i.id}`, (i,s) => eventScreenPath(s, i.id), (_,s) => ({ school_id: s.schoolId, ...familyQuery(s) }), 'events.view');
const workspaceEventRange = z.iso.datetime({ precision:3 }).refine(value =>
  value.endsWith('Z') && !value.startsWith('0000-') && new Date(value).toISOString() === value);
verifiedRead('workspace_events', 'Visible event list or exact event detail', 'events', all,
  z.object({ id:uuid.optional(), status:z.enum(['draft','published','cancelled','completed']).optional(),
    cursor:uuid.optional(), from:workspaceEventRange.optional(), to:workspaceEventRange.optional() }).strict()
    .refine(input => (!input.from || !input.to || input.from <= input.to) &&
      (!input.id || !input.status && !input.cursor && !input.from && !input.to)),
  i => i.id ? `/campus-events/${i.id}` : '/campus-events', (i,s) => eventScreenPath(s,i.id),
  (i,s) => ({ school_id:s.schoolId, ...familyQuery(s), ...(i.id ? {} : {
    limit:10, ...(i.status ? {status:i.status} : {}), ...(i.cursor ? {cursor:i.cursor} : {}),
    ...(i.from ? {from:i.from} : {}), ...(i.to ? {to:i.to} : {}),
  }) }));
catalogue.at(-1)!.discoveryHidden = true;
write('create_event', 'Prepare a school event draft', 'events', staff, event.createEventSchema, '/campus-events', (_,s) => eventScreenPath(s), { permission: 'events.manage' });
write('save_event', 'Save event draft', 'events', staff, event.saveEventSchema, i => `/campus-events/${i.id}/save`, (i,s) => eventScreenPath(s, i.id), { id: true, permission: 'events.manage' });
for (const action of ['publish','complete','discard'] as const) write(`${action}_event`, `${action} school event`, 'events', staff, event.eventActionSchema, i => `/campus-events/${i.id}/${action}`, (i,s) => eventScreenPath(s, i.id), { id: true, permission: 'events.manage' });
write('cancel_event', 'Cancel school event with a reason', 'events', staff, event.cancelEventSchema, i => `/campus-events/${i.id}/cancel`, (i,s) => eventScreenPath(s, i.id), { id: true, permission: 'events.manage' });
write('event_rsvp', 'Respond to event invitation', 'events', family, event.rsvpSchema, i => `/campus-events/${i.id}/rsvp`, (i,s) => eventScreenPath(s, i.id), { id: true, student: true });

const assignmentContextParameter = { class:'class_section_id', offering:'offering_id', self:'student_id', dependent:'student_id', person:'person_id' } as const;
const assignmentToolArguments = z.object({
  context:assignmentSourceSchema.shape.context.optional(), context_id:uuid.optional(),
  page:assignmentSourceSchema.shape.page.optional(), id:uuid.optional(),
}).strict().refine(input=>Boolean(input.context)===Boolean(input.context_id));
export function assignmentSource(input: unknown, scope: AgentScope) {
  const parsed=assignmentToolArguments.parse(input);
  const context=parsed.context ?? (scope.portal==='parent' ? 'dependent' : scope.portal==='student' ? 'self' : undefined);
  const source=assignmentSourceSchema.safeParse({
    ...parsed, context, context_id:parsed.context_id ?? scope.studentId, page:parsed.page ?? 1,
  });
  if (!source.success) throw new BadRequestException('Choose a current learning context to read published assignments.');
  const {context_id}=source.data;
  const allowed=context==='dependent' ? scope.portal==='parent' && context_id===scope.studentId
    : context==='self' ? scope.portal==='student' && context_id===scope.studentId
    : context==='person' ? scope.portal!=='parent' : staff.includes(scope.portal);
  if (!allowed) throw new ForbiddenException('This learning context is unavailable in the current conversation.');
  return source.data;
}
function assignmentReadRequest(input: unknown, scope: AgentScope): ApiCommand {
  const source=assignmentSource(input,scope);
  const base='/learning/assignments/';
  const parameter=assignmentContextParameter[source.context];
  if (!source.id) return {method:'GET',path:base,query:{[parameter]:source.context_id,page:source.page}};
  const detail=`${base}${source.id}/`;
  if (parameter==='student_id' || parameter==='person_id') {
    return {method:'GET',path:`${detail}${parameter==='person_id'?'people':'work'}/${source.context_id}/`};
  }
  return {method:'GET',path:detail,query:{page:source.page}};
}
function assignmentScreen(input: unknown,scope: AgentScope) {
  const {context,context_id,page,id}=assignmentSource(input,scope);
  const params=new URLSearchParams({scope:context,[assignmentContextParameter[context]]:context_id});
  if (id) params.set('assignment',id);
  if (page>1) params.set('page',String(page));
  return `/areas/messages/assignments?${params.toString()}`;
}
catalogue.push({
  name:'workspace_learning_assignments', title:'Published learning assignments', domain:'diary', portals:all, kind:'read',
  description:'Read published individual assignments and exact status in an authorized class, offering or learner context. For the conversation’s own learner or selected child, leave context and context_id empty. For named classes, offerings or a canonical academic learner, use find_tools with the assignment context to obtain the authorized identity.',
  schema:assignmentToolArguments, observationSafety:'verified_read',
  contract:observed('Reads published assignments and bounded progress without changing learning records.'),
  request:assignmentReadRequest, screen:assignmentScreen,
});

const assignmentWorkTarget = z.object({ id:uuid, context:z.enum(['self','person']).optional(), context_id:uuid.optional() }).strict()
  .refine(input=>Boolean(input.context)===Boolean(input.context_id));
const assignmentWorkInput = <T extends z.ZodType>(body:T) => z.object({ ...assignmentWorkTarget.shape, body, basis_id:uuid }).strict();
const assignmentWriters: Portal[] = ['principal','teacher','student'];
catalogue.push({name:ASSIGNMENT_WORK_READ,title:'Your current saved assignment work',domain:'diary',portals:assignmentWriters,kind:'read',
  schema:assignmentWorkTarget,discoveryHidden:true,observationSafety:'verified_read',
  description:'Checks the exact own assignment and saved draft revisions for a requested change.',
  contract:observed('Checks the learner’s current saved assignment work without changing it.'),
  request:assignmentReadRequest,screen:assignmentScreen,
});
const assignmentTargets = (input:Record<string,unknown>) => assignmentWorkTarget.parse({id:input.id,
  ...(input.context!==undefined ? {context:input.context,context_id:input.context_id} : {})});
const draftBody = assistantLearnerDraft.omit({command_id:true});
const submitBody = assistantAssignmentSubmit.omit({command_id:true});
for (const saving of [true,false]) {
  const name = saving ? assignmentDraftCapability : assignmentSubmitCapability;
  const schema = saving ? assignmentWorkInput(draftBody) : assignmentWorkInput(submitBody);
  const toolSchema = saving ? assignmentWorkTarget.safeExtend({response:assistantLearnerDraft.shape.body}) : assignmentWorkTarget;
  catalogue.push({ name,title:saving?'Save your assignment draft':'Submit your saved assignment', domain:'diary',portals:assignmentWriters,kind:'write',
    description:saving?'Save the exact response the learner supplied to their own published assignment. Supply the exact assignment id from an authorized read. Saving does not submit an attempt.':
      'Prepare a human review of the learner’s current saved draft and attached files for one exact published assignment. Resolve the assignment id from an authorized read. If the draft is not saved, ask the learner to save it before this review.',
    contract:saving?monitored('Saves the exact learner response and records one draft receipt.'):reviewed('Submits the exact saved response and attachments as one immutable attempt.','Submit assignment'),
    schema,toolSchema,recordArguments:assignmentTargets,
    parseArguments:value=>toolSchema.parse(value),
    prepare:{read:ASSIGNMENT_WORK_READ,input:assignmentTargets,bind:(args:Record<string,unknown>,raw:unknown)=>{
      const basis=assignmentWorkBasis.parse(raw);
      if (basis.id!==args.id || !basis.can_write || !saving && (!basis.can_submit || !basis.draft_revision || !basis.has_response && !basis.attachment_count)) {
        throw new ConflictException(saving?'This assignment does not currently accept a draft update.':'Save eligible work before requesting a submission review.');
      }
      return {...assignmentTargets(args),body:{expected_revision:basis.draft_revision, expected_assignment_revision:basis.assignment_revision,
        expected_manifest_hash:basis.manifest_hash,...(saving ? {body:args.response} : {attempt_id:randomUUID()})}};
    }},
    request:(input,scope,commandId)=>{
      const parsed=schema.parse(input), target=assignmentReadRequest(assignmentTargets(parsed),scope);
      const body={...parsed.body,command_id:uuid.parse(commandId)};
      return saving ? {method:'PUT',path:target.path,body:assistantLearnerDraft.parse(body)}
        : {method:'POST',path:`${target.path}submit/`,body:assistantAssignmentSubmit.parse(body)};
    },
    screen:(input,scope)=>assignmentScreen(assignmentTargets(input),scope),
  });
}

const operationalBrowsePage = z.number().int().min(1).max(100_000).optional();
const resourceBrowseStates = ['all','outstanding','overdue','returned','questions'] as const;
const resourcesHref = (query:Record<string,unknown>) => {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(query)) {
    if (typeof value === 'string' || typeof value === 'number') params.set(key,String(value));
  }
  return '/areas/resources' + (params.size ? `?${params.toString()}` : '');
};
verifiedRead('workspace_resources','Visible Resources list or exact detail','resources',all,
  z.object({ view:z.enum(['loans','items','mine']).optional(),state:z.enum(resourceBrowseStates).optional(),
    page:operationalBrowsePage,id:uuid.optional(),holding_id:uuid.optional() }).strict()
    .refine(i => i.holding_id ? !i.id && !i.view && !i.state && !i.page
      : i.id ? (!i.view || i.view === 'mine') && !i.state && !i.page : !!i.view),
  (i,s)=>schoolPath(s,i.id ? `resources/loans/${i.id}` : i.holding_id ? 'resources/options' : 'resources/workspace'),
  i=>resourcesHref(i.id ? { view:i.view,loan_id:i.id } : i.holding_id ? { view:'items',holding_id:i.holding_id } : { view:i.view,state:i.state,page:i.page }),
  i=>i.id ? { view:i.view ?? 'loans' } : i.holding_id ? { holding_id:i.holding_id } : { view:i.view,state:i.state,page:i.page });
catalogue.at(-1)!.discoveryHidden = true;
verifiedRead('my_resource_borrowing','My borrowed items, due dates and loan status','resources',all,
  z.object({ state:z.enum(resourceBrowseStates).optional(),page:operationalBrowsePage }).strict(),
  (_,s)=>schoolPath(s,'resources/workspace'),i=>resourcesHref({ view:'mine',state:i.state,page:i.page }),
  i=>({ view:'mine',state:i.state,page:i.page }));
catalogue.push(...resourceLoanQuestionCapabilities);
catalogue.push(...accommodationOfferCapabilities);

const diningReadDate = z.iso.date().refine(value => value >= '1900-01-01' && value <= '2200-12-31');
const diningHref = (i:{ surface:string; date?:string; page?:number; id?:string }) => {
  const params = new URLSearchParams();
  if (i.surface==='services' || i.surface==='service') params.set('view','services');
  if (i.date) params.set('date',i.date);
  if (i.page && i.page!==1) params.set(i.surface==='service'?'service_page':'page',String(i.page));
  if (i.id) params.set(i.surface==='service'?'service_id':i.surface==='session'?'session_id':'series_id',i.id);
  return '/areas/dining' + (params.size ? `?${params.toString()}` : '');
};
verifiedRead('workspace_dining','Visible Dining menus, services and exact published details','dining',all,
  z.object({surface:z.enum(['availability','services','service','session','plan_date']),id:uuid.optional(),date:diningReadDate.optional(),page:operationalBrowsePage}).strict()
    .refine(i => i.surface==='availability' ? !!i.date && !i.id : i.surface==='services' ? !i.id :
      i.surface==='service' ? !!i.id && !i.date : i.surface==='session' ? !!i.id && !i.date && !i.page : !!i.id && !!i.date && !i.page),
  (i,s)=>schoolPath(s,`dining/${i.surface==='availability'?'availability':i.surface==='services'?'workspace':
    i.surface==='service'?`services/${i.id}`:i.surface==='session'?`sessions/${i.id}`:`plans/${i.id}/dates/${i.date}`}`),
  diningHref,i=>i.surface==='availability'?{from:i.date,until:i.date,page:i.page}:
    i.surface==='services'?{view:'services',date:i.date,page:i.page}:i.surface==='service'?{page:i.page}:{});
catalogue.at(-1)!.discoveryHidden = true;
verifiedRead('dining_menus','Published dining menus and serving hours on a campus-local day','dining',all,
  z.object({ date:diningReadDate.optional(),page:operationalBrowsePage }).strict(),
  (_,s)=>schoolPath(s,'dining/availability'),(i,s)=>diningHref({surface:'availability',...i,date:i.date??schoolDate(s.timezone)}),
  (i,s)=>{ const selected=i.date??schoolDate(s.timezone);return {from:selected,until:selected,page:i.page}; });

verifiedRead('assessments', 'Assessment cycles, assessments and permitted references', 'assessments', staff,
  z.strictObject({ context_kind:z.enum(['class_term','learning_offering']).optional() }), (_,s) => schoolPath(s,'assessments/workspace'),
  (_,s) => assessmentScreenPath(s), i=>i.context_kind==='learning_offering'?{academic_context:'offering_v1'}:{}, 'assessments.view');
verifiedRead('assessment_details', 'Assessment details, result register and revision', 'assessments', staff, idInput, (i,s) => schoolPath(s,`assessments/${i.id}`), (i,s) => assessmentScreenPath(s, i.id), () => ({ projection_only:'1' }), 'assessments.view');
verifiedRead('my_results', 'Published subject marks and assessment results', 'assessments', family, empty, (_,s) => schoolPath(s,'assessments/family'), (_,s) => assessmentScreenPath(s), (_,s) => familyQuery(s));
verifiedRead('workspace_assessments', 'Visible assessment work and exact projected detail', 'assessments', staff,
  z.object({ id: uuid.optional() }).strict(), (i,s) => schoolPath(s,i.id ? `assessments/${i.id}` : 'assessments/workspace'),
  (i,s) => assessmentScreenPath(s,i.id), (i) => i.id ? { projection_only: '1' } : { academic_context: 'offering_v1' });
catalogue.at(-1)!.discoveryHidden = true;
verifiedRead('workspace_family_assessment_results', 'Visible published learner assessments', 'assessments', family,
  z.object({ id: uuid.optional(), publication_id: uuid.optional() }).strict()
    .refine(value => Boolean(value.id) === Boolean(value.publication_id)),
  (_,s) => schoolPath(s,'assessments/family'),
  (i,s) => assessmentResultsHref(relationshipScope(s)!,s.studentId!, [['assessment_id',i.id],['publication_id',i.publication_id]]),
  (_,s) => familyQuery(s));
catalogue.at(-1)!.discoveryHidden = true;
write('create_assessment_cycle', 'Create assessment cycle', 'assessments', ['principal'], cycleInput, (_,s) => schoolPath(s,'assessments/cycles'), (_,s) => assessmentScreenPath(s));
const [classAssessment,offeringAssessment]=assessmentInput.options;
const assessmentCreationTool=classAssessment.omit({context_kind:true,offering_id:true,class_section_id:true,subject_id:true}).extend({
  context_kind:z.enum(['class_term','learning_offering']).default('class_term'), class_section_id:uuid.optional(),
  subject_id:uuid.optional(),offering_id:uuid.optional(),
}).strict();
const assessmentCreationReview=z.strictObject({body:assessmentCreationTool,basis_id:uuid});
catalogue.push({ name:'create_assessment',title:'Create assessment with examiner and moderator',domain:'assessments',portals:['principal'],kind:'write',
  description:'Prepare a draft assessment in a class or learning offering. Read the assessment workspace for the appropriate context to obtain the real cycle, scope, examiner and moderator. Ask for missing details.',
  contract:reviewed('Creates the exact reviewed assessment draft in the selected academic context.','Create assessment'),
  schema:assessmentCreationReview,toolSchema:assessmentCreationTool,
  parseArguments(value) {
    const input=assessmentCreationTool.parse(value);
    const body=input.context_kind==='learning_offering' ? offeringAssessment.omit({idempotency_key:true}).strict().parse(input)
      : classAssessment.strict().parse(input);
    return {body};
  },
  request(input,scope,actionId) {
    const {body}=assessmentCreationReview.parse(input);
    const command=assessmentInput.parse(body.context_kind==='learning_offering' ? {...body,idempotency_key:actionId} : body);
    return {method:'POST',path:schoolPath(scope,'assessments'),body:command};
  },
  screen:(_input,scope)=>assessmentScreenPath(scope),
});
write('save_marks', 'Save explicitly supplied marks and feedback', 'assessments', staff, resultsInput, (i,s) => schoolPath(s,`assessments/${i.id}/results`), (i,s) => assessmentScreenPath(s, i.id), { id: true, permission: 'assessments.mark' });
for (const action of ['schedule','open-marking','submit','approve','return','publish','cancel'] as const) write(`${action.replace('-','_')}_assessment`, `${action} assessment register`, 'assessments', staff, actionInput, (i,s) => schoolPath(s,`assessments/${i.id}/actions/${action}`), (i,s) => assessmentScreenPath(s, i.id), { id: true, permission: 'assessments.view' });
verifiedRead('report_cards', 'Report-card schemes and releases', 'reports', staff, empty, (_,s) => schoolPath(s,'academic-reports/workspace'), 'report-cards', () => ({ academic_context:'offering_v1' }), 'reports.comment');
verifiedRead('my_report_cards', 'Published report cards', 'reports', family, empty, (_,s) => schoolPath(s,'academic-reports/family'), (_,s) => assessmentScreenPath(s), (_,s) => familyQuery(s));
verifiedRead('report_scheme', 'Report-card scheme and subject components', 'reports', ['principal'], idInput, (i,s) => schoolPath(s,`academic-reports/schemes/${i.id}`), 'report-cards', () => ({}), 'assessments.view');
verifiedRead('report_release', 'Report-card release details and revision', 'reports', staff, idInput, (i,s) => schoolPath(s,`academic-reports/batches/${i.id}`), (i,s) => screenPath(s,'report-cards',{ batch: i.id }), () => ({}), 'reports.comment');
verifiedRead('workspace_report_releases', 'Visible reports workspace and release detail', 'reports', staff,
  z.object({ id:uuid.optional() }).strict(), (i,s) => schoolPath(s,i.id ? `academic-reports/batches/${i.id}` : 'academic-reports/workspace'),
  i => i.id ? `/areas/reports/remarks?batch=${i.id}` : '/areas/reports/remarks',
  i => i.id ? {} : { academic_context:'offering_v1' }, 'reports.comment');
catalogue.at(-1)!.discoveryHidden = true;
verifiedRead('workspace_family_report_releases', 'Visible published progress and exact report release', 'reports', family,
  z.object({ id:uuid.optional() }).strict(), (_,s) => schoolPath(s,'academic-reports/family'),
  (i,s) => `/areas/reports/progress?${new URLSearchParams({scope:relationshipScope(s)!,student_id:s.studentId!,
    ...(i.id ? {report_batch_id:i.id} : {})}).toString()}`, (_,s) => familyQuery(s));
catalogue.at(-1)!.discoveryHidden = true;
write('create_report_scheme', 'Create report-card scheme', 'reports', ['principal'], schemeInput, (_,s) => schoolPath(s,'academic-reports/schemes'), 'report-cards');
write('save_report_subjects', 'Save report-card subject weighting', 'reports', ['principal'], subjectPlanInput, (i,s) => schoolPath(s,`academic-reports/schemes/${i.id}/subjects`), 'report-cards', { id: true, method: 'PUT' });
write('activate_report_scheme', 'Activate report-card scheme', 'reports', ['principal'], revisionInput, (i,s) => schoolPath(s,`academic-reports/schemes/${i.id}/activate`), 'report-cards', { id: true });
write('generate_report_cards', 'Generate a report-card release', 'reports', ['principal'], generateInput, (i,s) => schoolPath(s,`academic-reports/schemes/${i.id}/generate`), 'report-cards', { id: true });
// Per-student remarks carry both IDs in the body; the gateway verifies both were read.
write('report_comment', 'Save a report-card remark', 'reports', staff, z.object({ ...commentInput.shape, student_id: uuid }), (i,s) => schoolPath(s,`academic-reports/batches/${i.id}/students/${i.body.student_id}/comments`), 'report-cards', { id: true, method: 'PUT', permission: 'reports.comment' });
export const reportReleaseReviewBasis = z.object({
  batch: z.object({ id:uuid, revision:z.number().int().positive(), status:z.enum(['draft','reviewed','published','cancelled']),
    review_mode:z.enum(['owner_review','independent']), generated_by:uuid }),
  students:z.array(z.object({ outcome:z.string() })),
});
export type ReportReleaseAction = 'review' | 'publish' | 'cancel';
export function assertReportReleaseAction(action: ReportReleaseAction, status: string, canReview: boolean) {
  if (action==='review' && (!canReview || status!=='draft') || action==='publish' && status!=='reviewed'
      || action==='cancel' && !['draft','reviewed'].includes(status)) {
    throw new ConflictException('This release is not ready for that action. Check the current release before requesting a new review.');
  }
}
for (const action of ['review','publish','cancel'] as const) {
  const title = action === 'review' ? 'Review a draft report release' : action === 'publish' ? 'Publish a reviewed report release' : 'Cancel a draft or reviewed report release';
  write(`${action}_report_cards`,title,'reports',['principal'],reportBatchActionInput,
    (i,s)=>schoolPath(s,`academic-reports/batches/${i.id}/actions/${action}`),
    i=>`/areas/reports/remarks?batch=${String(i.id)}`,{id:true});
  catalogue.at(-1)!.prepare = {
    read:'report_release',
    input: args => ({ id:args.id }),
    bind: (args, raw, scope) => {
      const { batch, students } = reportReleaseReviewBasis.parse(raw);
      if (batch.id !== args.id) throw new ConflictException('The current release does not match the selected report.');
      if (action === 'review' && batch.review_mode === 'independent' && batch.generated_by === scope.userId) {
        throw new ForbiddenException('This release needs an independent reviewer.');
      }
      assertReportReleaseAction(action,batch.status,students.every(student=>student.outcome!=='incomplete'));
      return args;
    },
  };
}
// Retain the display contract for records already stored under these names.
for (const capability of RETIRED_REPORT_RELEASE_ACTIONS) {
  retainedCapabilities.push({
    name:capability, title:`Earlier report release proposal (${capability.split('_')[0]!})`, domain:'reports',
    description:'A retained report release proposal.', portals:['principal'], kind:'write', schema:z.object({}),
    contract:reviewed('Retained report release proposal.'),
    screen:i => `/areas/reports/remarks?batch=${String(i.id)}`,
  });
}

read('insights', 'Attendance, results and school analytics with denominators', 'insights', all, z.object({ period:z.enum(['term','30','90']).optional(),class_id:uuid.optional() }).strict(), (_,s) => schoolPath(s,`analytics/${s.portal}`), (i,s)=>insightsScreenPath(s,'',i), (i,s) => ({ ...i, ...familyQuery(s) }), 'attendance.view');
read('principal_analytics','Attendance and results analysis','insights',['principal'],principalReportInput,(_,s)=>schoolPath(s,'analytics/principal/report'),(i,s)=>insightsScreenPath(s,'',i));
catalogue.find(cap=>cap.name==='principal_analytics')!.description='Analyze a student by name/admission number, class or whole institution: recorded attendance, subject percentages and published marks. Use the same period in separate calls to compare learner, class and school; never substitute school data for a learner. Ambiguous names return choices. Pagination never changes aggregate totals.';
read('principal_review','Principal operational review','insights',['principal'],principalReviewInput,(_,s)=>schoolPath(s,'principal-insights/review'),(i,s)=>insightsScreenPath(s,({attendance:'review',learning:'learning-review',followups:'followups',coverage:'operations',fees:'finance'} as Record<string,string>)[i.topic],{date:i.date,insight_days:i.days,class:i.class_section_id,insight_threshold:i.threshold}));
catalogue.find(cap=>cap.name==='principal_review')!.description='Principal decision review: attendance declines and recording gaps, published learning results, open follow-ups, next-week cover/deadline conflicts or aggregate fee ageing. Read-only evidence, not automatic decisions or communication.';
for(const name of ['insights','principal_analytics']) {
  const capability=catalogue.find(cap=>cap.name===name)!;
  capability.schema=capability.schema.extend({chart:chartChoice.optional().describe('Chart preset: attendance_comparison = BAR percentages by subject/class; attendance_breakdown = DONUT present/absent/late records (NOT subject bars); attendance_trend = LINE over time; results_comparison = BAR published subject/class averages; results_distribution = DONUT scored-result bands; none = no chart. Match the requested chart. Values come only from the API.')});
  const request=capability.request!;
  capability.request=(input,scope)=>{const query={...input};delete query.chart;return request(query,scope);};
}
read('school_insights', 'Principal attention and decision-support indicators', 'insights', ['principal'], empty, (_,s) => schoolPath(s,'principal-insights'), (_,s) => insightsScreenPath(s), () => ({}));
verifiedRead('staff_workspace', 'Staff directory, responsibilities, leave and cover', 'staff', staff, empty, (_,s) => schoolPath(s,'staff/workspace'), (_,s) => screenPath(s,s.portal === 'teacher' ? 'responsibilities' : 'staff'), () => ({ projection_only:'1' }));
for (const [name, title, href] of [
  ['workspace_staff_assignments', 'Your staff assignments', '/areas/responsibilities/mine?projection_only=1'],
  ['workspace_staff_leave_review', 'Staff leave review projection', '/areas/responsibilities/leave?projection_only=1&view=review'],
] as const) {
  verifiedRead(name, title, 'staff', staff, empty, (_,s) => schoolPath(s,'staff/workspace'), () => href, () => ({ projection_only:'1' }));
  catalogue.at(-1)!.discoveryHidden = true;
}
write('create_staff_profile','Create a staff profile','staff',['principal'],profileInput,(_,s)=>schoolPath(s,'staff/profiles'),'staff');
write('create_staff_leave_policy','Create a staff leave policy','staff',['principal'],policyInput,(_,s)=>schoolPath(s,'staff/leave-policies'),'staff');
write('request_staff_leave','Apply for staff leave','staff',['teacher'],requestLeaveInput,(_,s)=>schoolPath(s,'staff/leave-requests'),'leave');
write('decide_staff_leave','Review staff leave','staff',['principal'],decideLeaveInput,(i,s)=>schoolPath(s,`staff/leave-requests/${i.id}/decision`),'staff',{id:true});
write('withdraw_staff_leave','Withdraw my staff leave request','staff',['teacher'],withdrawLeaveInput,(i,s)=>schoolPath(s,`staff/leave-requests/${i.id}/withdraw`),'leave',{id:true});
write('respond_to_responsibility','Accept or decline an assigned responsibility','staff',['teacher'],z.object({decision:z.enum(['accepted','declined']),note:z.string().max(500),expected_revision:z.number().int().positive()}),(i,s)=>schoolPath(s,`staff/responsibilities/${i.id}/response`),'responsibilities',{id:true});
write('assign_cover','Assign a replacement for an open coverage task','staff',['principal'],z.object({replacement_staff_profile_id:uuid,note:z.string().max(500),expected_revision:z.number().int().positive()}),(i,s)=>schoolPath(s,`staff/coverage-tasks/${i.id}/assign`),'staff',{id:true});
write('set_cover_fallback_policy','Set the deadline and automatic fallback for unfilled leave cover','staff',['principal'],coveragePolicyInput,(_,s)=>schoolPath(s,'staff/coverage-policy'),(_,s)=>screenPath(s,'staff',{section:'policies'}),{method:'PATCH'});
write('respond_to_coverage','Accept or decline a cover request','staff',['teacher'],z.object({decision:z.enum(['accepted','declined']),note:z.string().max(500),expected_revision:z.number().int().positive()}),(i,s)=>schoolPath(s,`staff/coverage-tasks/${i.id}/response`),'responsibilities',{id:true});
read('school_records', 'School terms, classes and subjects', 'records', staff, empty, (_,s) => schoolPath(s,'administration'), 'administration', () => ({}), 'sis.manage');
verifiedRead('find_students', 'Find students by name or admission number; use next_cursor for more. Basic identity/class by default. Use profile details only if the user specifically asks for birth date or guardian contacts.', 'records', staff, z.object({search:z.string().max(80).default(''),cursor:uuid.optional(),details:z.enum(['basic','profile']).default('basic')}).strict(), '/people/students', 'students', (i,s)=>({search:i.search,cursor:i.cursor,school_id:s.schoolId}), 'sis.manage');
catalogue.at(-1)!.permissionScope='institution';
catalogue.find(cap=>cap.name==='find_students')!.modelProjection=(data,input)=>input?.details==='profile'?data:{
  ...data,results:data.results?.map((student:any)=>({id:student.id,person_id:student.person_id,name:student.name,first_name:student.first_name,last_name:student.last_name,admission_number:student.admission_number,class_name:student.class_name,roll_number:student.roll_number})),
};
verifiedRead('enrollment_options', 'Class and term references for student enrollment', 'records', staff, empty, '/people/enrollment-options', 'students', (_,s)=>({school_id:s.schoolId}), 'sis.manage');
catalogue.at(-1)!.permissionScope='institution';
for (const [kind,schema] of [['terms',operations.termSchema],['classes',operations.classSchema],['subjects',operations.subjectSchema]] as const) {
  write(`create_${kind}`, `Create school ${kind}`, 'records', staff, schema, (_,s) => schoolPath(s,`catalog/${kind}`), 'administration', { permission: 'sis.manage' });
}
write(RETIRED_LEARNER_INTAKE_ACTION,'Create a student record and enrollment','records',staff,operations.studentSchema,(_,s)=>schoolPath(s,'students'),'students',{permission:'sis.manage'});
retainedCapabilities.push(catalogue.pop()!);
write('update_student','Update student admission number and birth date','records',staff,operations.studentUpdateSchema,(i,s)=>schoolPath(s,`students/${i.id}`),'students',{id:true,method:'PATCH',permission:'sis.manage'});
const studentEnrollmentUpdate=catalogue.at(-1)!;
const studentEnrollmentTool=studentEnrollmentUpdate.toolSchema!.omit({ first_name:true,last_name:true });
studentEnrollmentUpdate.toolSchema=studentEnrollmentTool;
studentEnrollmentUpdate.parseArguments=value=>{
  const { record_id, ...body }=studentEnrollmentTool.parse(value);
  return { id:record_id,body };
};
studentEnrollmentUpdate.description='Update admission number and birth date for an existing student enrollment record. Read the exact student first. For names, use the canonical People name correction tool.';
write('add_school_closure','Add a holiday or school closure','timetable',['principal'],z.object({term_id:uuid,starts_on:date,ends_on:date,kind:z.enum(['public_holiday','local_holiday','emergency_closure']),label:z.string().min(3).max(160),reason:z.string().min(3).max(500)}),'/principal/calendar/closures','calendar');
write('set_teaching_target','Set curriculum teaching-time target','timetable',['principal'],z.object({term_id:uuid,class_section_id:uuid,subject_id:uuid,target_minutes:z.number().int().min(30).max(120000),expected_revision:z.number().int().nonnegative(),reason:z.string().min(3).max(500)}),'/principal/timetable/targets','timetable');
verifiedRead('fee_workspace', 'Invoices, payments and fee reviews', 'fees', all, empty, (_,s) => schoolPath(s,'fees/workspace'), 'fees', (_,s) => familyQuery(s), 'fees.manage');
verifiedRead('student_fees', 'Read invoices, outstanding balances, payments and fee reviews for one student. Use the student ID from find_students or another authorized record.', 'fees', staff,
  z.object({student_id:uuid}).strict(), (_,s)=>schoolPath(s,'fees/workspace'), (i,s)=>screenPath(s,'fees',{student_id:i.student_id}), i=>({student_id:i.student_id}), 'fees.manage');
catalogue.find(cap=>cap.name==='student_fees')!.title='Student fees';
for(const name of ['student_fees','fee_workspace'])catalogue.find(cap=>cap.name===name)!.modelProjection=feeModelProjection;
verifiedRead('fee_students', 'Find eligible students for school invoices by name or admission number', 'fees', staff,
  z.strictObject({ search: z.string().trim().max(80).default(''), cursor: uuid.optional() }), (_,s) => schoolPath(s,'fees/students'), 'fees', i => i, 'fees.manage');
write('create_invoice', 'Create fee invoice', 'fees', staff, operations.invoiceSchema, (_,s) => schoolPath(s,'fees/invoices'), 'fees', { permission: 'fees.manage' });
write('record_payment', 'Record a payment already received; does not transfer money', 'fees', staff, operations.paymentSchema, (i,s) => schoolPath(s,`fees/invoices/${i.id}/payments`), 'fees', { id: true, permission: 'fees.manage' });
write('report_fee_payment','Report a payment already made for school verification; does not send money','fees',['parent'],feeRequestSchema.options[0],(i,s)=>schoolPath(s,`fees/invoices/${i.id}/reviews`),'fees',{id:true});
write('query_fee_charge','Ask the school about an invoice charge','fees',['parent'],feeRequestSchema.options[1],(i,s)=>schoolPath(s,`fees/invoices/${i.id}/reviews`),'fees',{id:true});
write('review_fee_submission','Respond to a fee query or verify an explicitly checked payment','fees',staff,feeDecisionSchema,(i,s)=>schoolPath(s,`fees/reviews/${i.id}/decision`),'fees',{id:true,permission:'fees.manage'});
verifiedRead('published_policies', 'Published school policies', 'policies', all, empty, (_,s) => schoolPath(s,'governance/policies'), (_,s) => screenPath(s,s.portal === 'principal' ? 'governance' : 'policies'), () => ({}));
verifiedRead('my_transport', 'My selected learner’s journey, approved plan and ride state', 'transport', family, dateInput, (_,s) => `/departure/${s.portal === 'student' ? 'student' : 'family'}`, (_,s) => departureScreenPath(s), (i,s) => ({ ...i,...(s.portal==='parent'?familyQuery(s):{}) }));
catalogue.at(-1)!.sourceProjection=projectFamilyDeparture;
verifiedRead('assigned_journeys', 'My assigned transport rides and duty status at this campus', 'transport', staff, empty, '/departure/collector', (_,s) => departureScreenPath(s), () => ({}), 'departure.collect');
catalogue.at(-1)!.sourceProjection=projectAssignedDeparture;
verifiedRead('transport_workspace', 'School routes, scheduled trips, service patterns and plans', 'transport', ['principal'], empty, (_,s) => `/departure/schools/${s.schoolId}/workspace`, (_,s) => departureScreenPath(s), () => ({}), 'departure.manage');
catalogue.at(-1)!.sourceProjection=projectManagedDeparture;
verifiedRead('transport_trip','Planned journey, roster and duty revision','transport',['principal'],idInput,(i,s)=>`/departure/schools/${s.schoolId}/trips/${i.id}`,(i,s)=>departureScreenPath(s,i.id),()=>({}),'departure.manage');
catalogue.at(-1)!.sourceProjection=projectManagedTrip;
write('plan_transport_trip','Plan a dated ride on an existing route; does not start the bus','transport',['principal'],z.object({route_id:uuid,service_date:date,direction:z.enum(['to_institution','from_institution']),scheduled_departure_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),assigned_collector_user_id:uuid,backup_collector_user_id:uuid.nullable().optional()}),(_,s)=>`/departure/schools/${s.schoolId}/trips`,(_,s)=>departureScreenPath(s),{permission:'departure.manage'});
write('plan_transport_service','Schedule recurring rides on an existing route','transport',['principal'],z.object({route_id:uuid,label:z.string().min(2).max(120),direction:z.enum(['to_institution','from_institution']),weekdays:z.array(z.number().int().min(1).max(7)).min(1).max(7),departure_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),primary_collector_user_id:uuid,backup_collector_user_id:uuid.nullable().optional(),valid_from:date,valid_until:date.nullable().optional()}),(_,s)=>`/departure/schools/${s.schoolId}/service-patterns`,(_,s)=>departureScreenPath(s),{permission:'departure.manage'});
write('generate_transport_trips','Prepare dated rides from an existing service schedule, up to six weeks','transport',['principal'],z.object({from_date:date,to_date:date,pattern_id:uuid}),(_,s)=>`/departure/schools/${s.schoolId}/trips/generate`,(_,s)=>departureScreenPath(s),{permission:'departure.manage'});
write('request_transport_cover','Request a colleague to cover or exchange my planned ride','transport',['teacher'],z.object({requester_trip_id:uuid,request_type:z.enum(['cover','exchange']),target_user_id:uuid,target_trip_id:uuid.nullable().optional(),reason:z.string().min(3).max(500)}),'/departure/collector/duty-swaps',(_,s)=>departureScreenPath(s),{permission:'departure.collect'});
write('respond_transport_cover','Accept or decline a transport duty-change request','transport',['teacher'],z.object({decision:z.enum(['accepted','rejected']),expected_revision:z.number().int().positive(),note:z.string().max(500).default('')}),i=>`/departure/collector/duty-swaps/${i.id}/respond`,(_,s)=>departureScreenPath(s),{id:true,permission:'departure.collect'});

// Intentional human-only boundaries: no model tool ever posts these commands.
for (const [name,title,domain,page,portals] of [
  ['transport_controls','Boarding, physical handover, location sharing and collection authority require the responsible person in Transport.','transport','departure',all],
  ['safeguarding','Safeguarding reports and decisions require the authorized human reviewer.','safety','safeguarding',staff],
  ['account_security','Passwords, identity, MFA and account access changes require the secure account screen.','security','',all],
  ['attendance_reconciliation','Unexplained offline or paper attendance discrepancies require human reconciliation.','attendance','attendance',['principal']],
  ['staff_changes','Staff role, leave and responsibility changes use the reviewed Staff workflow.','staff','staff',staff],
  ['student_enrollment','Bulk learner imports, guardian links and authority changes require the owning People workflow.','records','students',staff],
  ['event_consent','Consent and collection authority require the authorized guardian in the event screen.','events','events',family],
  ['leave_authorization','Guardian leave authorization requires the authorized guardian in the leave-request screen.','leave','leave',family],
  ['policy_changes','Policy drafting, publication and authority rules use the reviewed Governance workflow.','policies','governance',['principal']],
  ['attachments_and_print','Upload documents or print records from the corresponding app screen; chat cannot attach or print files.','files','more',all],
] as const) {
  catalogue.push({ name, title, description: title, domain, portals: [...portals], schema: empty, kind:'handoff', contract:humanOnly(title), screen: (_,s) => name === 'account_security'
    ? '/account/security'
    : name === 'event_consent'
      ? eventScreenPath(s)
      : name === 'transport_controls'
        ? departureScreenPath(s)
        : screenPath(s,name === 'staff_changes' && s.portal === 'teacher' ? 'responsibilities' : page) });
}

catalogue.push(...peopleParityCapabilities,...financeParityCapabilities,...financeCorrectionCapabilities,...academicParityCapabilities,...operationsParityCapabilities);
catalogue.push(...assignmentParityCapabilities,...attendanceParityCapabilities,...diningParityCapabilities,...enrollmentParityCapabilities);
catalogue.push(...resultsReportsParityCapabilities);
catalogue.push(...visitPlanningCapabilities);

export const CAPABILITIES: readonly Capability[] = catalogue;
// The register picker needs class context, not a second copy of every weekly slot.
catalogue.find(cap=>cap.name==='class_registers')!.modelProjection=value=>({date:value.date,classes:value.classes});
/** Screen destinations are application-owned; the model never supplies a URL. */
export function verificationScreen(cap:Capability,input:any,scope:AgentScope,data?:any,basis?:any) {
  if(cap.name==='principal_analytics'||cap.name==='insights')return insightsScreenPath(scope,input.topic==='results'||String(input.chart??'').startsWith('results_')?'results':'attendance',{period:input.period??'term',...(input.group_by==='class'?{compare:'class'}:{}),...(data?.student?.id&&cap.name==='principal_analytics'?{student_id:data.student.id}:{}),...(data?.class_id||input.class_id?{class:data?.class_id??input.class_id}:{})});
  const record=data?.plan??basis?.plan??data??basis;
  if (cap.domain==='notifications') return screenPath(scope,scope.portal==='parent'?'home':'',{ notifications:'open' });
  if (cap.name==='find_students'&&data?.results?.length===1) return screenPath(scope,'students',{student:data.results[0].id});
  if (cap.name==='class_updates'&&scope.portal==='principal') return screenPath(scope,'attendance',input);
  if (cap.name==='student_attendance') {
    const selected=data?.selected??basis?.selected;
    return screenPath(scope,'attendance',{ class_section_id:selected?.class?.id,date:data?.date??input.date,student_id:selected?.student?.id });
  }
  if (cap.name==='attendance_register'||cap.name==='record_attendance'||cap.name==='record_student_attendance'||cap.name==='register_history') {
    const fields=input.body??input;
    return screenPath(scope,'attendance',{ class_section_id:fields.class_section_id??input.id,date:fields.date,student_id:fields.student_id });
  }
  if (cap.name==='schedule_settings'||cap.name.includes('repeating_timetable')||cap.name==='prepare_academic_year') return screenPath(scope,'timetable',{ settings:'home',term:input.body?.term_id??input.term_id });
  if (cap.name.includes('day_plan')&&scope.portal==='principal') return screenPath(scope,'timetable',{ date:input.body?.date??input.date??record?.date,class:input.body?.class_section_id??record?.class_section_id });
  if (cap.name==='create_conversation') return messageScreenPath(scope,data?.id??data?.conversation?.id);
  if (cap.name==='create_assessment') return assessmentScreenPath(scope, data?.id??data?.assessment?.id);
  if (cap.name==='report_repair'&&data?.id) return `/areas/facilities?repair_id=${String(data.id)}`;
  if (cap.name==='create_event') return eventScreenPath(scope, data?.id ? String(data.id) : undefined);
  if (cap.name==='create_message_group') return messageScreenPath(scope,data?.id??data?.conversation?.id);
  if (cap.name==='plan_transport_trip'&&data?.id) return departureScreenPath(scope,String(data.id));
  if (cap.name==='plan_transport_service'||cap.name==='generate_transport_trips') return departureScreenPath(scope,null,{section:'roster'});
  if (cap.name==='create_staff_profile'&&data?.id) return screenPath(scope,`staff/${String(data.id)}`);
  if (cap.domain==='staff'&&scope.portal==='principal'&&/leave|cover/.test(cap.name)) return screenPath(scope,'staff',{section:'leave'});
  if (cap.name==='create_student'||cap.name==='update_student') return screenPath(scope,'students',{student:input.id??data?.id,student_key:input.body?.admission_number});
  if (cap.name==='create_invoice'||cap.name==='record_payment') return screenPath(scope,'fees',{invoice:cap.name==='record_payment'?input.id:data?.id});
  if (cap.name==='query_fee_charge'||cap.name==='report_fee_payment'||cap.name==='review_fee_submission') return screenPath(scope,'fees',{view:'reviews',invoice:cap.name==='review_fee_submission'?undefined:input.id});
  if (cap.domain==='leave') return screenPath(scope,'leave',{ leave_id:input.id??data?.id });
  if (['report_scheme','create_report_scheme','save_report_subjects','activate_report_scheme'].includes(cap.name)) return screenPath(scope,'report-cards',{ scheme:input.id??data?.id,view:'schemes' });
  if (cap.name==='generate_report_cards'||cap.name==='report_comment') return screenPath(scope,'report-cards',{ batch:cap.name==='report_comment'?input.id:data?.id,view:'releases' });
  return cap.screen(input,scope,data,basis);
}
export function availableCapabilities(scope: AgentScope, includeHistory = false) {
  return (includeHistory ? [...CAPABILITIES,...retainedCapabilities] : CAPABILITIES).filter(cap => cap.portals.includes(scope.portal)
    && (scope.portal !== 'teacher' || !cap.permission || scope.permissions.includes(cap.permission))
    && (!cap.permissionScope || !cap.permission || scope.portal === 'principal' || scope.institutionPermissions?.includes(cap.permission))
    && (scope.proFeaturesEnabled !== false || isBasicAssistantCapability(cap.name)));
}
// Small, evidence-linked answers remain available without the Pro preview.
// Actions, analytics, charts, discovery of other records and workflows require Pro.
export function isBasicAssistantCapability(name: string) {
  return name === 'my_attendance' || name.endsWith('_overview');
}
export function capabilityTool(capability: Capability): ToolDefinition {
  const schema = capability.toolSchema ?? capability.schema;
  return { name: capability.name, description: modelToolDescription(capability), parameters: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) };
}
/** Only typed references may use lookup labels. Free text is displayed verbatim. */
const reviewReferences = new WeakMap<Capability,readonly string[]>();
export function reviewReferencePaths(capability:Capability):readonly string[] {
  const cached=reviewReferences.get(capability);
  if (cached) return cached;
  const body=capability.schema.shape.body;
  const paths:string[]=[];
  if (body instanceof z.ZodType) {
    function visit(shape:z.core.JSONSchema._JSONSchema,path:string[]) {
      if (typeof shape==='boolean' || path.length>8 || paths.length>=64) return;
      if (path.length && (shape.format==='uuid' || shape.anyOf?.length===2 &&
        shape.anyOf.some(branch=>branch.format==='uuid') && shape.anyOf.some(branch=>branch.type==='null'))) {
        paths.push(path.join('.'));
      }
      for (const [key,child] of Object.entries(shape.properties??{})) {
        if (/^[a-z][a-z_0-9]{0,39}$/u.test(key)) visit(child,[...path,key]);
      }
      if (shape.items && !Array.isArray(shape.items)) visit(shape.items,[...path,'*']);
    }
    visit(z.toJSONSchema(body,{io:'input',unrepresentable:'any'}),[]);
  }
  reviewReferences.set(capability,paths);
  return paths;
}

export { capabilityManifest };
export function findCapabilities(query: string, available: readonly Capability[], contextDomains: string[] = []) {
  const words = routingWords(query);
  const normalized = query.toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim();
  const explicit = intentDomains(query);
  const domains = explicit.length ? explicit : contextDomains.slice(-1);
  const preferred = domains.flatMap(domain=>domainStarters[domain]??[]);
  const ranked = available.filter(cap => !cap.discoveryHidden).map(cap => {
    const tokens = new Set(routingWords(`${cap.name.replace(/_/g,' ')} ${cap.description}`));
    const preference = preferred.indexOf(cap.name);
    const exact=normalized !== '' && normalized === cap.name.replaceAll('_',' ');
    const score = (exact?200:0) + (domains.includes(cap.domain)?30:0) + (preference>=0?40-preference:0)
      + words.reduce((sum,word)=>sum+(tokens.has(word)?2:0),0);
    return {cap,score};
  }).sort((a,b)=>b.score-a.score);
  return ranked.filter(item=>item.score>0).slice(0,12).map(item=>item.cap);
}
