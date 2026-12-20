import { validReviewedExamClock } from './assessment-clock';
import type { AssessmentDetail,ExamCandidateStatus } from '../../../packages/contracts/src/assessments';
import type { NativePendingAction,NativePendingInput,NativePendingScope,NativePendingFile } from './native-pending-action';
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const object = (value: unknown): Record<string,unknown> | null => !!value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : null;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value>0;
const text = (value: unknown,max: number,min = 0): value is string => typeof value === 'string' && value.trim().length>=min && value.length<=max;
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const only = (value: Record<string,unknown>,keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const lifecycleStatus: Record<string,string> = {schedule: 'scheduled','open-marking': 'marking',submit: 'submitted',approve: 'moderated',return: 'marking',publish: 'published',cancel: 'cancelled','revise-draft-time':'draft','revise-scheduled-time':'scheduled'};
export const assessmentDetailPath = (schoolId: string,id: string) => `/api/v1/schools/${encodeURIComponent(schoolId)}/assessments/${encodeURIComponent(id)}/`;
type Snapshot = {assessmentId: string;schoolId: string;kind: string;status: string;sittingId?: string;studentId?: string|null;learnerId?: string;personId?: string;actorId?: string;maximum?: number;results?: Array<[string,string|null,number]>;candidateIds?: string[];candidateKey?: 'student_id'|'candidate_id'};
function snapshot(detail: AssessmentDetail,schoolId: string): Snapshot {return {assessmentId: detail.assessment.id,schoolId,kind: detail.assessment.assessment_kind,status: detail.assessment.status,...(detail.exam_operation ? {sittingId: detail.exam_operation.sitting.id} : {})};}
function operation(detail: AssessmentDetail) {const value = detail.exam_operation;if (!value || !positive(value.sitting.revision)) throw new Error('Open the exact saved examination sitting before recording its operation.');return value;}
function mayOperate(detail: AssessmentDetail) {return detail.viewer_role === 'admin' || detail.exam_operation?.viewer_assignment?.status === 'accepted';}
type CandidateIdentity = { candidate_id?: string | null; student_id?: string | null };
export const examCandidateId = (candidate: CandidateIdentity) => candidate.student_id ?? candidate.candidate_id ?? '';
const candidateKey = (detail: AssessmentDetail) => detail.assessment.context_kind === 'learning_offering' ? 'candidate_id' : 'student_id';
const requestedCandidateKey = (record: Record<string, unknown>) => 'candidate_id' in record ? 'candidate_id' : 'student_id';
const matchesCandidate = (record: CandidateIdentity | Record<string, unknown>, request: Record<string, unknown>) => record[requestedCandidateKey(request)] === request[requestedCandidateKey(request)];
const evidenceIdentityValid = (meta: Snapshot) => uuid(meta.studentId) || meta.studentId === null && uuid(meta.learnerId) && uuid(meta.personId);
const matchesEvidenceLearner = (record: { student_id?: unknown; learner_id?: unknown; person_id?: unknown }, meta: Snapshot) => record.student_id === meta.studentId && (meta.studentId !== null || record.learner_id === meta.learnerId && record.person_id === meta.personId);
export function assessmentResultsInput(detail: AssessmentDetail,schoolId: string,records: Array<Record<string,unknown>>): NativePendingInput {
  if (!['marking','published'].includes(detail.assessment.status) || !['admin','examiner'].includes(detail.viewer_role) || !records.length || records.length>500) throw new Error('This saved result register is not currently writable.');
  const source = {...snapshot(detail,schoolId),maximum: Number(detail.assessment.maximum_marks),results: detail.results.map(row => [row.id,row.student_id,row.revision])};
  return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}results/`,body: {expected_assessment_revision: detail.assessment.revision,results: records},serverKey: null,replayPolicy: 'same_request',source: {kind: 'assessment_results',sourceId: detail.assessment.id,revision: detail.assessment.revision,fingerprint: JSON.stringify(source)}};
}
export function assessmentLifecycleInput(detail: AssessmentDetail,schoolId: string,action: string,note: string,moderator?: string,lateMarkingReason?: string): NativePendingInput {
  const durable = ['submit','approve','return','publish','assign-moderator','revise-scheduled-time'].includes(action) || ['schedule','cancel'].includes(action) && ['exam','practical','viva'].includes(detail.assessment.assessment_kind);
  return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}actions/${action}/`,body: {expected_revision: detail.assessment.revision,note: note.trim(), ...(action === 'assign-moderator' ? { moderator_user_id: moderator } : {}), ...(action === 'open-marking' && lateMarkingReason ? { late_marking_reason: lateMarkingReason.trim() } : {})},serverKey: durable ? 'idempotency_key' : null,replayPolicy: durable ? 'same_request' : 'inspect_only',source: {kind: 'assessment_lifecycle',sourceId: detail.assessment.id,revision: detail.assessment.revision,fingerprint: JSON.stringify(snapshot(detail,schoolId))}};
}
export function assessmentDraftTimeInput(detail: AssessmentDetail, schoolId: string, scheduledAt: string, durationMinutes: number, reviewedTimeZone?: string, rescheduleReason?: string): NativePendingInput {
  const rescheduling = detail.assessment.status === 'scheduled';
  if (detail.viewer_role !== 'admin' || (!['draft','scheduled'].includes(detail.assessment.status) || rescheduling && (!rescheduleReason || rescheduleReason.trim().length < 3)) || ['exam','practical','viva'].includes(detail.assessment.assessment_kind)
    || (reviewedTimeZone !== undefined && (detail.assessment.assessment_kind !== 'class_test' || !validReviewedExamClock(reviewedTimeZone)))
    || !instant(scheduledAt) || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
    throw new Error('Choose a valid draft assessment time and duration.');
  }
  const action = assessmentLifecycleInput(detail, schoolId, rescheduling ? 'revise-scheduled-time' : 'revise-draft-time', rescheduling ? rescheduleReason! : 'Updated draft assessment time');
  return { ...action, body: { ...action.body, scheduled_at: scheduledAt, duration_minutes: durationMinutes, ...(reviewedTimeZone ? {reviewed_time_zone: reviewedTimeZone} : {}) } };
}
export function examSittingInput(detail: AssessmentDetail,schoolId: string,action: 'start'|'complete'): NativePendingInput {const op = operation(detail);if (!mayOperate(detail) || op.sitting.state !== (action === 'start' ? 'ready' : 'in_progress')) throw new Error('This sitting transition is not currently available.');return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}sitting/actions/${action}/`,body: {expected_revision: op.sitting.revision},replayPolicy: 'inspect_only',source: {kind: 'exam_sitting',sourceId: op.sitting.id,revision: op.sitting.revision,fingerprint: JSON.stringify(snapshot(detail,schoolId))}};}
export function examInvigilationInput(detail: AssessmentDetail,schoolId: string,actorId: string,decision: 'accepted'|'declined',note: string): NativePendingInput {const op = operation(detail),assignment = op.viewer_assignment;if (!assignment || assignment.user_id !== actorId || assignment.status !== 'offered' || assignment.invitation_status?.can_respond === false || !text(note,500,decision === 'declined' ? 3 : 0)) throw new Error('This exact invigilation offer is not currently open for your response.');return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}sitting/invigilators/${assignment.id}/response/`,body: {expected_revision: assignment.revision,decision,note: note.trim()},serverKey: 'command_id',source: {kind: 'assessment_invigilation',sourceId: assignment.id,revision: assignment.revision,fingerprint: JSON.stringify({...snapshot(detail,schoolId),actorId})}};}
export function examAttendanceInput(detail: AssessmentDetail,schoolId: string,rows: Array<{candidateId: string;status: ExamCandidateStatus;note: string}>,now: string,reason: string): NativePendingInput {
  const op = operation(detail), key = candidateKey(detail);
  if (!mayOperate(detail) || op.sitting.state !== 'in_progress' || !instant(now)) throw new Error('Candidate attendance can be recorded only during this current sitting.');
  const seen = new Set<string>(),records: Record<string,unknown>[] = [];
  for (const row of rows) {
    const saved = op.candidates.find(candidate => examCandidateId(candidate) === row.candidateId);
    if (!saved || !uuid(saved[key]) || seen.has(row.candidateId) || !['unrecorded','present','absent','late','left_early'].includes(row.status) || !text(row.note,500)) throw new Error('Review each exact candidate, observation and note before saving.');
    seen.add(row.candidateId);
    if (row.status === saved.attendance_status && row.note === (saved.attendance_note ?? '')) continue;
    if (row.status === 'unrecorded') throw new Error('A saved candidate decision cannot be cleared to unknown. Choose the observed status.');
    if (saved.attendance_status !== 'unrecorded' && reason.trim().length < 3 && row.note.trim().length < 3) throw new Error('Explain corrections to an existing exam attendance decision.');
    records.push({[key]: saved[key], status: row.status,note: row.note.trim(),observed_at: now,expected_revision: saved.attendance_revision});
  }
  if (!records.length || records.length>500 || !text(reason,500)) throw new Error('Choose at least one changed candidate observation within the current batch limit.');
  return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}sitting/attendance/`,body: {expected_revision: op.sitting.revision,records,...(reason.trim() ? {reason: reason.trim()} : {})},replayPolicy: 'inspect_only',source: {kind: 'exam_attendance',sourceId: op.sitting.id,revision: op.sitting.revision,fingerprint: JSON.stringify({...snapshot(detail,schoolId),candidateKey: key,candidateIds: op.candidates.map(candidate => candidate[key])})}};
}
export function examIncidentInput(detail: AssessmentDetail,schoolId: string,input: {candidateId: string;category: string;severity: string;summary: string;observedAt: string}): NativePendingInput {
  const op = operation(detail), key = candidateKey(detail);
  const selected = input.candidateId ? op.candidates.find(candidate => examCandidateId(candidate) === input.candidateId) : undefined;
  if (!mayOperate(detail) || op.sitting.state !== 'in_progress' || input.candidateId && !uuid(selected?.[key]) || !['conduct','health','materials','timing','other'].includes(input.category) || !['info','minor','major'].includes(input.severity) || !text(input.summary,1000,3) || !instant(input.observedAt)) throw new Error('Choose the current sitting or one frozen candidate, then record the observed incident facts and time.');
  return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}sitting/incidents/`,body: {expected_revision: op.sitting.revision,[key]: selected?.[key] ?? null,category: input.category,severity: input.severity,summary: input.summary.trim(),observed_at: input.observedAt},replayPolicy: 'inspect_only',source: {kind: 'exam_incident_creation',sourceId: op.sitting.id,revision: op.sitting.revision,fingerprint: JSON.stringify({...snapshot(detail,schoolId),candidateKey: key,candidateIds: op.candidates.map(candidate => candidate[key])})}};
}
export function examIncidentResolutionInput(detail: AssessmentDetail,schoolId: string,id: string,resolution: string): NativePendingInput {const op = operation(detail),incident = op.incidents.find(row => row.id === id);if (!mayOperate(detail) || !incident || incident.state !== 'open' || !text(resolution,1000,3)) throw new Error('Choose one current open incident and explain its resolution.');return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}sitting/incidents/${id}/resolve/`,body: {expected_revision: incident.revision,resolution: resolution.trim()},replayPolicy: 'inspect_only',source: {kind: 'exam_incident',sourceId: id,revision: incident.revision,fingerprint: JSON.stringify(snapshot(detail,schoolId))}};}
export function assessmentEvidenceInput(detail: AssessmentDetail,schoolId: string,resultId: string,file: NativePendingFile,reason: string): NativePendingInput {
  const result = detail.results.find(row => row.id === resultId);
  if (!result || detail.assessment.status !== 'marking' || !['admin','examiner'].includes(detail.viewer_role) || !text(reason,500,3)) throw new Error('Evidence can be added only to an exact result during authorized marking.');
  const identity = {...snapshot(detail,schoolId), studentId: result.student_id, ...(result.student_id === null ? {learnerId: result.learner_id, personId: result.person_id} : {})};
  if (!evidenceIdentityValid(identity)) throw new Error('The current result does not identify an exact learner. Refresh the register before uploading.');
  return {endpoint: `${assessmentDetailPath(schoolId,detail.assessment.id)}results/${resultId}/evidence/`,multipart: {fields: {reason: reason.trim()},file},replayPolicy: 'same_request',source: {kind: 'assessment_evidence',sourceId: resultId,revision: detail.assessment.revision,fingerprint: JSON.stringify(identity)}};
}

/** Exact restored request shapes; the owning service rechecks authority again. */
export function assessmentOperationsActionAllowed(record: NativePendingAction,scope: NativePendingScope) {
  try {
    const source = record.source,meta = object(JSON.parse(source?.fingerprint ?? 'null')) as Snapshot | null;
    if (record.method !== 'POST' || !source || !positive(source.revision) || !uuid(source.sourceId) || !meta || !uuid(meta.assessmentId) || meta.schoolId !== scope.schoolId || !text(meta.kind,100,1)) return false;
    const root = assessmentDetailPath(scope.schoolId,meta.assessmentId),read = new URL(record.refreshPath,'https://thatcampus.invalid'),owner = new URL(record.ownerHref,'https://thatcampus.invalid');
    if (!['/areas/assessments/assigned','/areas/assessments/manage'].includes(owner.pathname) || owner.searchParams.getAll('assessment').length !== 1 || owner.searchParams.get('assessment') !== meta.assessmentId) return false;
    if (read.pathname !== root || [...read.searchParams.keys()].some(key => !['evidence_id','incident_id'].includes(key)) || ['evidence_id','incident_id'].some(key => read.searchParams.has(key) && (read.searchParams.getAll(key).length !== 1 || !uuid(read.searchParams.get(key))))) return false;
    if (source.kind === 'assessment_evidence') return record.endpoint === `${root}results/${source.sourceId}/evidence/` && record.payload.kind === 'multipart' && record.replayPolicy === 'same_request' && only(record.payload.fields,['reason']) && text(record.payload.fields.reason,500,3) && evidenceIdentityValid(meta) && record.payload.file.size<=10*1024*1024 && ['application/pdf','image/jpeg','image/png'].includes(record.payload.file.type);
    if (record.payload.kind !== 'json') return false;
    const body = object(JSON.parse(record.payload.body));if (!body) return false;
    if (source.kind === 'assessment_results') {
      if (record.endpoint !== `${root}results/` || source.sourceId !== meta.assessmentId || record.replayPolicy !== 'same_request' || body.expected_assessment_revision !== source.revision || !only(body,['expected_assessment_revision','results']) || !Array.isArray(body.results) || !body.results.length || body.results.length>500 || !Array.isArray(meta.results) || typeof meta.maximum !== 'number' || !Number.isFinite(meta.maximum) || meta.maximum<=0) return false;
      const ids = new Set<string>();for (const value of body.results) {const row = object(value),saved = meta.results.find(item => Array.isArray(item) && item[0] === row?.result_id);if(!row || !saved || ids.has(String(row.result_id)) || !uuid(row.result_id) || row.expected_revision !== saved[2] || !['scored','absent','exempt','withheld','not_evaluated'].includes(String(row.outcome)) || !text(row.grade,24) || !text(row.feedback,1000) || !text(row.reason,500,3) || !only(row,['result_id','outcome','marks','grade','feedback','expected_revision','reason']) || (row.outcome === 'scored' ? typeof row.marks !== 'number' || !Number.isFinite(row.marks) || row.marks<0 || row.marks>meta.maximum : row.marks !== null)) return false;ids.add(row.result_id);}
      return true;
    }
    if (source.kind === 'assessment_lifecycle' && [`${root}actions/revise-draft-time/`,`${root}actions/revise-scheduled-time/`].includes(record.endpoint)) {
      const rescheduling = record.endpoint.endsWith('/revise-scheduled-time/');
      return source.sourceId === meta.assessmentId && meta.status === (rescheduling ? 'scheduled' : 'draft') && !['exam','practical','viva'].includes(meta.kind)
        && (rescheduling ? record.replayPolicy === 'same_request' && body.idempotency_key === record.clientId : record.replayPolicy === 'inspect_only') && body.expected_revision === source.revision
        && only(body,['expected_revision','note','scheduled_at','duration_minutes','reviewed_time_zone',...(rescheduling ? ['idempotency_key'] : [])]) && (body.reviewed_time_zone === undefined || meta.kind === 'class_test' && validReviewedExamClock(body.reviewed_time_zone)) && text(body.note,1000,rescheduling ? 3 : 0)
        && instant(body.scheduled_at) && positive(body.duration_minutes) && Number(body.duration_minutes) <= 1440;
    }
    if (source.kind === 'assessment_lifecycle') {const action = record.endpoint.slice(`${root}actions/`.length).replace(/\/$/,'');const durable = ['submit','approve','return','publish','assign-moderator'].includes(action) || ['schedule','cancel'].includes(action) && ['exam','practical','viva'].includes(meta.kind);return source.sourceId === meta.assessmentId && record.endpoint === `${root}actions/${action}/` && ['schedule','open-marking','submit','approve','return','publish','cancel','assign-moderator'].includes(action) && (action !== 'assign-moderator' || uuid(body.moderator_user_id)) && body.expected_revision === source.revision && text(body.note,1000) && (body.late_marking_reason === undefined || action === 'open-marking' && text(body.late_marking_reason,1000,3)) && only(body,['expected_revision','note',...(action === 'open-marking' ? ['late_marking_reason'] : []),...(action === 'assign-moderator' ? ['moderator_user_id'] : []),...(durable ? ['idempotency_key'] : [])]) && (durable ? record.replayPolicy === 'same_request' && body.idempotency_key === record.clientId : record.replayPolicy === 'inspect_only');}
    if (!uuid(meta.sittingId)) return false;
    if (source.kind === 'assessment_invigilation') return record.endpoint === `${root}sitting/invigilators/${source.sourceId}/response/` && meta.actorId === scope.actorId && body.command_id === record.clientId && body.expected_revision === source.revision && ['accepted','declined'].includes(String(body.decision)) && text(body.note,500,body.decision === 'declined' ? 3 : 0) && only(body,['command_id','expected_revision','decision','note']) && record.replayPolicy === 'same_request';
    if (record.replayPolicy !== 'inspect_only' || body.expected_revision !== source.revision) return false;
    if (source.kind === 'exam_sitting') return source.sourceId === meta.sittingId && [`${root}sitting/actions/start/`,`${root}sitting/actions/complete/`].includes(record.endpoint) && only(body,['expected_revision']);
    if (source.kind === 'exam_incident') return record.endpoint === `${root}sitting/incidents/${source.sourceId}/resolve/` && text(body.resolution,1000,3) && only(body,['expected_revision','resolution']);
    if (source.sourceId !== meta.sittingId || !Array.isArray(meta.candidateIds) || meta.candidateIds.some(id => !uuid(id))) return false;
    const key = meta.candidateKey ?? 'student_id';
    if (key !== 'student_id' && key !== 'candidate_id') return false;
    if (source.kind === 'exam_incident_creation') return record.endpoint === `${root}sitting/incidents/` && (body[key] === null || uuid(body[key]) && meta.candidateIds.includes(body[key])) && ['conduct','health','materials','timing','other'].includes(String(body.category)) && ['info','minor','major'].includes(String(body.severity)) && text(body.summary,1000,3) && instant(body.observed_at) && only(body,['expected_revision',key,'category','severity','summary','observed_at']);
    if (source.kind !== 'exam_attendance' || record.endpoint !== `${root}sitting/attendance/` || !only(body,['expected_revision','records','reason']) || body.reason !== undefined && !text(body.reason,500,3) || !Array.isArray(body.records) || !body.records.length || body.records.length>500) return false;
    const ids = new Set<string>();
    for (const value of body.records) {
      const row = object(value), id = row?.[key];
      if (!row || !uuid(id) || !meta.candidateIds.includes(id) || ids.has(id) || !positive(row.expected_revision) || !['present','late','absent','left_early'].includes(String(row.status)) || !text(row.note,500) || !instant(row.observed_at) || !only(row,[key,'status','observed_at','note','expected_revision'])) return false;
      ids.add(id);
    }
    return true;
  }catch{return false;}
}
export function assessmentOperationAcceptedPath(value: unknown,action: NativePendingAction) {
  const source = action.source!,meta = JSON.parse(source.fingerprint ?? 'null') as Snapshot,body = action.payload.kind === 'json' ? JSON.parse(action.payload.body) as Record<string,unknown> : action.payload.fields,item = object(value),root = assessmentDetailPath(meta.schoolId,meta.assessmentId);
  function fail(): never {throw new Error('The response did not confirm the exact assessment source, original request and reviewed revision. The action remains retained.');}
  if (!item)fail();
  if (source.kind === 'assessment_evidence') {if(action.payload.kind !== 'multipart')fail();const file = action.payload.file;if (!uuid(item.id) || item.school_id !== meta.schoolId || item.assessment_id !== meta.assessmentId || item.result_id !== source.sourceId || !matchesEvidenceLearner(item, meta) || item.uploaded_by !== action.scope.actorId || item.sha256 !== file.hash || item.size_bytes !== file.size || item.content_type !== file.type || item.original_name !== file.name || item.assessment_revision !== source.revision+1)fail();return `${root}?evidence_id=${item.id}`;}
  if (source.kind === 'assessment_lifecycle' && (action.endpoint.endsWith('/revise-draft-time/') || action.endpoint.endsWith('/revise-scheduled-time/'))) {
    if (item.id !== meta.assessmentId || item.school_id !== meta.schoolId || item.revision !== source.revision + 1
      || item.status !== (action.endpoint.endsWith('/revise-scheduled-time/') ? 'scheduled' : 'draft') || Date.parse(String(item.scheduled_at)) !== Date.parse(String(body.scheduled_at))
      || item.duration_minutes !== body.duration_minutes || body.reviewed_time_zone !== undefined && item.operating_timezone !== body.reviewed_time_zone) fail();
    return root;
  }
  if (source.kind === 'assessment_lifecycle' && action.endpoint.endsWith('/assign-moderator/')) {
    if (item.id !== meta.assessmentId || item.school_id !== meta.schoolId || item.revision !== source.revision + 1 ||
      item.status !== meta.status || item.pilot_single_reviewer !== false || item.moderator_user_id !== body.moderator_user_id) fail();
    return root;
  }
  if (source.kind === 'assessment_results' || source.kind === 'assessment_lifecycle') {const expected = source.kind === 'assessment_results' ? 'marking' : lifecycleStatus[action.endpoint.split('/').filter(Boolean).at(-1)!];if (item.id !== meta.assessmentId || item.school_id !== meta.schoolId || item.revision !== source.revision+1 || !expected || item.status !== expected)fail();return root;}
  if (source.kind === 'assessment_invigilation') {if(item.id !== source.sourceId || item.school_id !== meta.schoolId || item.assessment_id !== meta.assessmentId || item.sitting_id !== meta.sittingId || item.user_id !== meta.actorId || item.status !== body.decision || item.response_note !== body.note || item.revision !== source.revision+1)fail();return root;}
  if (source.kind === 'exam_sitting') {const sitting = object(item.sitting);if(!sitting || sitting.id !== meta.sittingId || sitting.school_id !== meta.schoolId || sitting.assessment_id !== meta.assessmentId || sitting.revision !== source.revision+1 || sitting.state !== (action.endpoint.includes('/start/') ? 'in_progress' : 'completed'))fail();return root;}
  if (source.kind === 'exam_attendance') {if(item.sitting_revision !== source.revision+1 || !Array.isArray(item.records) || !Array.isArray(body.records) || item.records.length !== body.records.length)fail();for(const raw of body.records){const row = object(raw)!;const found = item.records.map(object).find(value => value && matchesCandidate(value, row));if (!found || found.school_id !== meta.schoolId || found.sitting_id !== meta.sittingId || found.recorded_by !== action.scope.actorId || found.status !== row.status || found.note !== row.note || found.revision !== Number(row.expected_revision)+1 || Date.parse(String(found.observed_at)) !== Date.parse(String(row.observed_at)))fail();}return root;}
  const incident = source.kind === 'exam_incident_creation' ? object(item.incident) : item;
  if (!incident || !uuid(incident.id) || incident.school_id !== meta.schoolId || incident.sitting_id !== meta.sittingId)fail();
  if (source.kind === 'exam_incident_creation') {if (item.sitting_revision !== source.revision+1 || incident.revision !== 1 || incident.state !== 'open' || !matchesCandidate(incident, body) || incident.category !== body.category || incident.severity !== body.severity || incident.summary !== body.summary || Date.parse(String(incident.observed_at)) !== Date.parse(String(body.observed_at)))fail();return `${root}?incident_id=${incident.id}`;}
  if (source.kind !== 'exam_incident' || incident.id !== source.sourceId || incident.state !== 'resolved' || incident.revision !== source.revision+1 || incident.resolution !== body.resolution)fail();return root;
}
export function assessmentOperationSaved(value: unknown,action: NativePendingAction): AssessmentDetail {
  const data = object(value),assessment = object(data?.assessment),source = action.source!,meta = JSON.parse(source.fingerprint ?? 'null') as Snapshot,body = action.payload.kind === 'json' ? JSON.parse(action.payload.body) as Record<string,unknown> : action.payload.fields;
  if (!assessment || assessment.id !== meta.assessmentId || 'school_id' in assessment && assessment.school_id !== meta.schoolId || !positive(assessment.revision) || !Array.isArray(data?.results) || !Array.isArray(data?.publications)) throw new Error('The saved assessment did not match the acknowledged source.');
  const detail = value as AssessmentDetail;
  if (source.kind === 'assessment_results') {if (assessment.revision<source.revision+1)throw new Error('The saved result register has not reached the accepted revision.');for(const raw of body.results as unknown[]){const row = object(raw)!;const current = detail.results.find(result => result.id === row.result_id);if(!current || current.revision<Number(row.expected_revision)+1 || current.revision === Number(row.expected_revision)+1 && (current.outcome !== row.outcome || current.outcome === 'scored' && Number(current.marks) !== row.marks || current.feedback !== row.feedback))throw new Error('The accepted result revision and original decisions could not be found.');}}
  if (source.kind === 'assessment_evidence') {const id = new URL(action.refreshPath,'https://thatcampus.invalid').searchParams.get('evidence_id'),result = detail.results.find(row => row.id === source.sourceId && matchesEvidenceLearner(row, meta)),file = action.payload.kind === 'multipart' ? action.payload.file : null;if(!file || assessment.revision<source.revision+1 || !result?.evidence?.some(item => item.id === id && item.original_name === file.name && item.content_type === file.type && item.size_bytes === file.size))throw new Error('The exact acknowledged evidence is not present in the saved learner result.');}
  if (source.kind === 'assessment_lifecycle') {
    const assigned = action.endpoint.endsWith('/assign-moderator/');
    const expected = assigned ? meta.status : lifecycleStatus[action.endpoint.split('/').filter(Boolean).at(-1)!];
    if (assessment.revision < source.revision + 1 || assessment.revision === source.revision + 1 && assessment.status !== expected ||
      (action.endpoint.endsWith('/revise-draft-time/') || action.endpoint.endsWith('/revise-scheduled-time/')) && assessment.revision === source.revision + 1
        && (Date.parse(String(assessment.scheduled_at)) !== Date.parse(String(body.scheduled_at)) || assessment.duration_minutes !== body.duration_minutes || body.reviewed_time_zone !== undefined && assessment.time_zone !== body.reviewed_time_zone) ||
      assigned && (assessment.pilot_single_reviewer !== false || assessment.moderator_user_id !== body.moderator_user_id)) {
      throw new Error('The saved assessment has not reached the accepted transition.');
    }
  }
  if (source.kind.startsWith('exam_') || source.kind === 'assessment_invigilation') {const op = detail.exam_operation;if(!op || op.sitting.id !== meta.sittingId)throw new Error('The saved examination sitting changed.');if(source.kind === 'exam_attendance'){if(op.sitting.revision<source.revision+1)throw new Error('The saved sitting is older than the accepted attendance.');for(const raw of body.records as unknown[]){const row = object(raw)!,saved = op.candidates.find(candidate => matchesCandidate(candidate, row));if(!saved || saved.attendance_revision<Number(row.expected_revision)+1)throw new Error('An accepted candidate revision was not found.');}}if(source.kind === 'exam_sitting' && op.sitting.revision<source.revision+1)throw new Error('The saved sitting is older than the accepted transition.');if(source.kind === 'assessment_invigilation' && !op.invigilators.some(person => person.id === source.sourceId && person.revision>=source.revision+1))throw new Error('The exact answered invitation was not found.');if(source.kind === 'exam_incident_creation'){const id = new URL(action.refreshPath,'https://thatcampus.invalid').searchParams.get('incident_id');if(!op.incidents.some(incident => incident.id === id && incident.summary === body.summary && matchesCandidate(incident, body)))throw new Error('The exact acknowledged incident was not found.');}if(source.kind === 'exam_incident' && !op.incidents.some(incident => incident.id === source.sourceId && incident.revision>=source.revision+1 && incident.state === 'resolved'))throw new Error('The resolved incident revision was not found.');}
  return detail;
}
