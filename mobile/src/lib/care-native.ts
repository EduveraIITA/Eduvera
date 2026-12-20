import type { CareCaseSummary, CareRoleAssignment, CareWorkspace, CareCaseDetail, CareReceipt, CareHandler, OrphanedCareCase, CareKind, CareLearner } from '../../../packages/contracts/src/wire/features/restricted-care/api';
import { isInternalHref } from './api-policy';
export type { CareCaseSummary, CareRoleAssignment, CareWorkspace, CareCaseDetail, CareReceipt, CareHandler, OrphanedCareCase, CareKind, CareLearner };
export type CareMode = 'cases' | 'team';
export type CareActionKind = 'safety_action' | 'contact' | 'case_note' | 'reporting_required' | 'not_applicable' | 'external_report' | 'triage' | 'active' | 'closed' | 'reassign';
export const careKinds = ['child_safeguarding', 'learner_wellbeing'] as const;
export const careKindLabel = (kind?: CareKind) => kind === 'learner_wellbeing' ? 'Adult learner wellbeing' : 'Child safeguarding';
export const careAuthorityTypes = ['local_police', 'child_helpline', 'sjpu', 'child_welfare_committee', 'other'] as const;
export const careLabels: Record<string, string> = { open: 'New', triage: 'In triage', active: 'Active', closed: 'Closed', urgent: 'Urgent', priority: 'Priority', routine: 'Routine follow-up', assessment_required: 'Reporting assessment needed', reporting_required: 'External report required', reported: 'External report recorded', not_applicable: 'Reporting assessed as not applicable', sexual_safety: 'Sexual safety', physical_safety: 'Physical safety', emotional_wellbeing: 'Emotional wellbeing', neglect: 'Neglect', bullying: 'Bullying', cyber_safety: 'Cyber safety', other: 'Other concern', staff_observation: 'Staff observation', child_disclosure: 'Child disclosure', guardian_report: 'Guardian report', student_report: 'Student report', anonymous: 'Anonymous report', primary: 'Primary route', alternate: 'Alternate route', designated_lead: 'Designated safeguarding lead', deputy_lead: 'Deputy safeguarding lead', institution_head: 'Institution head', counsellor: 'Counsellor', external_liaison: 'External liaison', safety_action: 'Safety action', contact: 'Contact record', case_note: 'Case note', outcome: 'Outcome', handover: 'Handover', immediate_action_required: 'Immediate action required', actions_underway: 'Safety actions underway', no_immediate_danger: 'No immediate danger observed', unknown: 'Not known', sjpu: 'SJPU', local_police: 'Local police', child_welfare_committee: 'Child Welfare Committee', child_helpline: 'Child Helpline', external_report: 'Record external report', reassign: 'Confidential handover' };
export const careLabel = (value: string) => careLabels[value] ?? value.replaceAll('_', ' ');
/** Simulation uses its verified workspace clock sample, never device time. */
export function careCurrentInstant(mode: 'live' | 'simulation', virtualNow?: string, liveNow = () => new Date().toISOString()) {
  if (mode === 'live') return liveNow();
  return typeof virtualNow === 'string' && Number.isFinite(Date.parse(virtualNow)) ? virtualNow : '';
}
export const careUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
function fail(message = 'The protected care response could not be verified.'): never { throw new Error(message); }
const row = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail();
const text = (value: unknown, max = 6000): value is string => typeof value === 'string' && value.length <= max;
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const among = (value: unknown, values: readonly string[]) => typeof value === 'string' && values.includes(value);
const dates = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const roles = ['reporter', 'owner', 'backup', 'contributor', 'reviewer'];
export const careTeamRoles = ['designated_lead', 'deputy_lead', 'institution_head', 'counsellor', 'external_liaison'] as const;
function parseCareKind(value: unknown): CareKind {
  if (value === undefined) return 'child_safeguarding';
  if (!among(value, careKinds)) fail();
  return value as CareKind;
}
const routes = ['primary', 'alternate'];
const states = ['open', 'triage', 'active', 'closed'];
const reporting = ['assessment_required', 'reporting_required', 'reported', 'not_applicable'];
const list = <T,>(value: unknown, parse: (value: unknown) => T, max = 10000): T[] => { if (!Array.isArray(value) || value.length > max) fail(); return value.map(parse); };
function unique<T extends { id: string }>(values: T[]) { if (new Set(values.map(value => value.id)).size !== values.length) fail(); return values; }
export function careRoot(schoolId: string) { if (!careUuid(schoolId)) fail('Choose an exact campus for protected care.'); return `/api/v1/schools/${schoolId}/restricted-care`; }
export function careRoute(href: string) {
  if (!isInternalHref(href) || href.split('?')[0] !== '/areas/care/concerns' || href.includes('#')) return null;
  const params = new URLSearchParams(href.split('?')[1] ?? '');
  if (['section', 'case', 'case_revision', 'create', 'care_page', 'attention_notification_id'].some(key => params.getAll(key).length > 1) || params.has('section') && !['cases', 'team'].includes(params.get('section')!)) return null;
  const caseId = params.get('case'), creating = params.get('create') === 'concern';
  if (params.has('create') && !creating || params.has('case') && !careUuid(caseId) || caseId && creating || params.get('section') === 'team' && (caseId || creating) || params.has('attention_notification_id') && !careUuid(params.get('attention_notification_id')) || params.has('case_revision') && (!caseId || !/^[1-9][0-9]*$/.test(params.get('case_revision')!) || !Number.isSafeInteger(Number(params.get('case_revision')))) || params.has('care_page') && (!/^[1-9][0-9]*$/.test(params.get('care_page')!) || !Number.isSafeInteger(Number(params.get('care_page'))))) return null;
  return { params, section: (params.get('section') ?? 'cases') as CareMode, caseId, creating, page: Number(params.get('care_page') ?? 1), revision: params.has('case_revision') ? Number(params.get('case_revision')) : null };
}
export function careHref(href: string, values: { section?: CareMode; caseId?: string; creating?: boolean; page?: number }) {
  const parsed = careRoute(href); if (!parsed) fail('Open the current protected care workspace.');
  const query = new URLSearchParams(parsed.params); for (const key of ['case', 'case_revision', 'create', 'attention_notification_id', 'focus', 'report']) query.delete(key);
  if (values.section) query.set('section', values.section); if (values.caseId) { if (!careUuid(values.caseId)) fail(); query.set('case', values.caseId); } if (values.creating) query.set('create', 'concern');
  if (values.page !== undefined) { if (!positive(values.page)) fail(); if (values.page > 1) query.set('care_page', String(values.page)); else query.delete('care_page'); }
  return `/areas/care/concerns${query.size ? '?' + query : ''}`;
}
function summary(value: unknown): CareCaseSummary {
  const item = row(value);
  if (!careUuid(item.id) || item.student_id !== null && !careUuid(item.student_id) || !careUuid(item.owner_user_id) || !among(item.intake_route, routes) || !among(item.urgency, ['urgent', 'priority', 'routine']) || !among(item.status, states) || !among(item.reporting_state, reporting) || !positive(item.revision) || !among(item.assignment_role, roles) || !among(item.access_level, ['intake_only', 'full']) || !instant(item.opened_at) || !instant(item.last_activity_at) || !text(item.subject_name, 500) || !text(item.owner_name, 500) || !text(item.concern_category, 100) || !text(item.safety_state, 100)) fail();
  const kind = parseCareKind(item.care_kind), learnerId = item.learner_person_id ?? null;
  if (learnerId !== null && !careUuid(learnerId) || kind === 'learner_wellbeing' && item.student_id !== null || kind === 'child_safeguarding' && learnerId !== null) fail();
  return { care_kind: kind, learner_person_id: learnerId, id: item.id, student_id: item.student_id, owner_user_id: item.owner_user_id, intake_route: item.intake_route, urgency: item.urgency, concern_category: item.concern_category, safety_state: item.safety_state, status: item.status, reporting_state: item.reporting_state, opened_at: item.opened_at, last_activity_at: item.last_activity_at, revision: item.revision, assignment_role: item.assignment_role, access_level: item.access_level, subject_name: item.subject_name, owner_name: item.owner_name } as CareCaseSummary;
}
function team(value: unknown): CareRoleAssignment { const item = row(value); if (!careUuid(item.id) || !careUuid(item.user_id) || !among(item.role_kind, careTeamRoles) || !among(item.route_kind, routes) || !dates(item.valid_from) || item.valid_until !== null && (!dates(item.valid_until) || item.valid_until < String(item.valid_from)) || !among(item.status, ['active', 'revoked']) || !positive(item.revision) || !text(item.member_name, 500) || !text(item.email, 500) || !instant(item.created_at)) fail(); return { care_kind: parseCareKind(item.care_kind), id: item.id, user_id: item.user_id, role_kind: item.role_kind, route_kind: item.route_kind, valid_from: item.valid_from, valid_until: item.valid_until, status: item.status, revision: item.revision, member_name: item.member_name, email: item.email, created_at: item.created_at } as CareRoleAssignment; }
function handler(value: unknown): CareHandler { const item = row(value); if (!careUuid(item.id) || !text(item.name, 500) || !among(item.role_kind, careTeamRoles)) fail(); return { id: item.id, name: item.name, role_kind: item.role_kind } as CareHandler; }
export function parseCareWorkspace(value: unknown): CareWorkspace {
  const data = row(value), available = row(data.routes); if (typeof data.can_manage_team !== 'boolean' || !nonnegative(available.primary) || !nonnegative(available.alternate) || !text(data.legal_notice, 12000)) fail();
  const cases = unique(list(data.cases, summary)), assignments = unique(list(data.team, team));
  const candidates = unique(list(data.candidates, value => { const item = row(value); if (!careUuid(item.id) || !text(item.name, 500) || !text(item.email, 500) || !among(item.role, ['admin', 'staff'])) fail(); return { id: item.id, name: item.name, email: item.email, role: item.role } as CareWorkspace['candidates'][number]; }));
  if (!data.can_manage_team && (assignments.length || candidates.length)) fail();
  const students = unique(list(data.eligible_students, value => { const item = row(value); if (!careUuid(item.id) || !text(item.name, 500) || !text(item.admission_number, 100)) fail(); return { id: item.id, name: item.name, admission_number: item.admission_number } as CareWorkspace['eligible_students'][number]; }, 400));
  const adult = data.adult_routes === undefined ? { primary: 0, alternate: 0 } : row(data.adult_routes);
  if (!nonnegative(adult.primary) || !nonnegative(adult.alternate) || data.supports_learner_wellbeing !== undefined && typeof data.supports_learner_wellbeing !== 'boolean') fail();
  return { can_manage_team: data.can_manage_team, cases, team: assignments, candidates, eligible_students: students, routes: { primary: available.primary, alternate: available.alternate }, legal_notice: data.legal_notice, supports_learner_wellbeing: data.supports_learner_wellbeing === true, adult_routes: { primary: adult.primary, alternate: adult.alternate } };
}
export function parseCareLearners(value: unknown) {
  const data = row(value);
  if (!positive(data.page) || typeof data.has_more !== 'boolean') fail();
  const learners = unique(list(data.learners, value => {
    const item = row(value);
    if (!careUuid(item.id) || !text(item.name, 500) || !text(item.offering_name, 500)) fail();
    return { id: item.id, name: item.name, offering_name: item.offering_name } satisfies CareLearner;
  }, 40));
  return { learners, page: data.page, has_more: data.has_more };
}
export function careLearnersRequest(schoolId: string, search = '', page = 1, personId?: string, child = false) {
  if (!positive(page) || search.length > 150 || personId !== undefined && !careUuid(personId)) fail();
  return { path: `${careRoot(schoolId)}/${child ? 'students' : 'learners'}/`, body: JSON.stringify({ search, page, ...(personId ? { person_id: personId } : {}) }) };
}
export function parseCareDetail(value: unknown, caseId: string, schoolId: string, actorId: string): CareCaseDetail {
  const data = row(value), rawCase = row(data.case), access = row(data.access);
  if (rawCase.id !== caseId || rawCase.school_id !== schoolId || !among(access.assignment_role, roles) || !among(access.access_level, ['intake_only', 'full']) || typeof rawCase.ordinary_handler_involved !== 'boolean' || !text(rawCase.source_kind, 100) || rawCase.observed_at !== null && !instant(rawCase.observed_at) || rawCase.admission_number !== null && !text(rawCase.admission_number, 100) || !text(rawCase.reporter_name, 500) || typeof data.source_content_omitted !== 'boolean') fail();
  const item = summary({ ...rawCase, ...access });
  const entries = unique(list(data.entries, value => { const entry = row(value); if (!careUuid(entry.id) || !careUuid(entry.created_by) || !among(entry.entry_type, ['intake_note', 'safety_action', 'contact', 'case_note', 'outcome', 'handover', 'reporting_decision']) || !text(entry.note) || !instant(entry.created_at) || access.access_level === 'intake_only' && (entry.entry_type !== 'intake_note' || entry.created_by !== actorId)) fail(); return { id: entry.id, entry_type: entry.entry_type, note: entry.note, created_by: entry.created_by, created_at: entry.created_at } as CareCaseDetail['entries'][number]; }));
  const reports = unique(list(data.external_reports, value => { const report = row(value); if (!careUuid(report.id) || !careUuid(report.recorded_by) || !among(report.authority_type, item.care_kind === 'learner_wellbeing' ? ['local_police', 'other'] : careAuthorityTypes) || !instant(report.reported_at) || !instant(report.created_at) || !text(report.reference, 1000)) fail(); return { id: report.id, authority_type: report.authority_type, reported_at: report.reported_at, reference: report.reference, recorded_by: report.recorded_by, created_at: report.created_at } as CareCaseDetail['external_reports'][number]; }));
  const audits = unique(list(data.audits, value => { const audit = row(value); if (!careUuid(audit.id) || !text(audit.action, 100) || !text(audit.actor_name, 500) || !instant(audit.created_at)) fail(); return { id: audit.id, action: audit.action, actor_name: audit.actor_name, created_at: audit.created_at, metadata: {} }; }, 80));
  const candidates = unique(list(data.handover_candidates, handler));
  if (access.access_level === 'intake_only' && (reports.length || audits.length || candidates.length) || access.assignment_role !== 'owner' && candidates.length) fail();
  return { case: { ...item, source_kind: rawCase.source_kind, ordinary_handler_involved: rawCase.ordinary_handler_involved, observed_at: rawCase.observed_at, admission_number: rawCase.admission_number, reporter_name: rawCase.reporter_name } as CareCaseDetail['case'], access: access as CareCaseDetail['access'], entries, external_reports: reports, audits, handover_candidates: candidates, source_content_omitted: data.source_content_omitted };
}
export function parseCareOrphans(value: unknown) { const data = row(value); if (!positive(data.page) || !positive(data.pages) || !nonnegative(data.total) || data.pages !== Math.max(1, Math.ceil(data.total / 10))) fail(); const cases = unique(list(data.cases, value => { const item = row(value); if (!careUuid(item.id) || !positive(item.revision) || !among(item.intake_route, routes) || !text(item.owner_name, 500)) fail(); return { care_kind: parseCareKind(item.care_kind), id: item.id, revision: item.revision, intake_route: item.intake_route, owner_name: item.owner_name, candidates: unique(list(item.candidates, handler)) } as OrphanedCareCase; }, 10)); return { cases, page: data.page, pages: data.pages, total: data.total }; }
export function careAvailableActions(detail: CareCaseDetail): CareActionKind[] { if (detail.access.access_level !== 'full' || detail.case.status === 'closed') return []; return ['safety_action', 'contact', 'case_note', ...(['owner', 'reviewer'].includes(detail.access.assignment_role) ? ['reporting_required', 'not_applicable', 'external_report'] : []), 'triage', 'active', 'closed', ...(detail.access.assignment_role === 'owner' ? ['reassign'] : [])] as CareActionKind[]; }
export interface CareIntake { care_kind: CareKind; learner_person_id: string; student_id: string; intake_route: string; source_kind: string; urgency: string; concern_category: string; safety_state: string; ordinary_handler_involved: boolean; details: string }
export const newCareIntake = (kind: CareKind = 'child_safeguarding'): CareIntake => ({ care_kind: kind, learner_person_id: '', student_id: '', intake_route: 'primary', source_kind: 'staff_observation', urgency: 'priority', concern_category: 'emotional_wellbeing', safety_state: 'unknown', ordinary_handler_involved: false, details: '' });
export function careIntakeRoutes(workspace: CareWorkspace, kind: CareKind = 'child_safeguarding') {
  return kind === 'learner_wellbeing' ? workspace.adult_routes ?? { primary: 0, alternate: 0 } : workspace.routes;
}
export function careIntakeRouteConfigured(workspace: CareWorkspace, route: string, kind: CareKind = 'child_safeguarding') {
  return (route === 'primary' || route === 'alternate') && careIntakeRoutes(workspace, kind)[route] > 0;
}
export const careIntakeRouteUnavailable = (route: string) =>
  `${careLabel(route)} has no configured recipient. Use the institution’s approved reporting route.`;
export function careIntakeBody(form: CareIntake, workspace: CareWorkspace, commandId: string, verifiedLearners: CareLearner[] = []) {
  const note = form.details.trim(); if (!careUuid(commandId) || note.length < 20 || note.length > 6000 || !among(form.intake_route, routes) || form.ordinary_handler_involved && form.intake_route !== 'alternate' || form.student_id && !workspace.eligible_students.some(student => student.id === form.student_id) && !verifiedLearners.some(student => student.id === form.student_id) || !among(form.source_kind, ['staff_observation', 'child_disclosure', 'guardian_report', 'student_report', 'anonymous', 'other']) || !among(form.urgency, ['urgent', 'priority', 'routine']) || !among(form.concern_category, ['sexual_safety', 'physical_safety', 'emotional_wellbeing', 'neglect', 'bullying', 'cyber_safety', 'other']) || !among(form.safety_state, ['immediate_action_required', 'actions_underway', 'no_immediate_danger', 'unknown'])) fail('Review the current intake details and exact student/recipient route.');
  const adult = form.care_kind === 'learner_wellbeing';
  if (!among(form.care_kind, careKinds) || adult && (!workspace.supports_learner_wellbeing || Boolean(form.student_id) || form.source_kind === 'child_disclosure' || form.concern_category === 'neglect' || Boolean(form.learner_person_id) && !verifiedLearners.some(learner => learner.id === form.learner_person_id)) || !adult && form.learner_person_id) fail('Review the exact current learner and protected care purpose.');
  if (!careIntakeRouteConfigured(workspace, form.intake_route, form.care_kind)) {
    fail(careIntakeRouteUnavailable(form.intake_route));
  }
  const { care_kind, learner_person_id, ...intake } = form;
  return { ...intake, ...(adult ? { care_kind, learner_person_id: learner_person_id || null } : {}), details: note, student_id: form.student_id || null, observed_at: null, command_id: commandId };
}
export function careActionBody(detail: CareCaseDetail, kind: CareActionKind, draft: { note: string; owner: string; authority: string; reportedAt: string; revision: number }, now: string, commandId: string): Record<string, unknown> {
  if (!careUuid(commandId) || !careAvailableActions(detail).includes(kind) || draft.revision !== detail.case.revision) fail('Review the latest protected record before saving this action.');
  const note = draft.note.trim(), minimum = kind === 'external_report' ? 3 : ['reassign', 'reporting_required', 'not_applicable', 'triage', 'active', 'closed'].includes(kind) ? 20 : 10;
  const maximum = kind === 'external_report' || kind === 'reassign' ? 1000 : 6000; if (note.length < minimum || note.length > maximum) fail(`Enter a factual note of ${minimum}–${maximum} characters.`);
  const common = { expected_revision: draft.revision, command_id: commandId };
  if (['reporting_required', 'not_applicable'].includes(kind)) return { ...common, action: 'reporting_decision', reporting_state: kind, rationale: note };
  if (kind === 'external_report') {
    if (!among(draft.authority, detail.case.care_kind === 'learner_wellbeing' ? ['local_police', 'other'] : careAuthorityTypes)) fail('Choose the authority you contacted.');
    if (!instant(draft.reportedAt) || !instant(now) || Date.parse(draft.reportedAt) > Date.parse(now))
      fail('Choose the actual report time, no later than the current campus time.');
    return { ...common, action: 'external_report', authority_type: draft.authority, reported_at: new Date(draft.reportedAt).toISOString(), reference: note };
  }
  if (kind === 'reassign') { if (!detail.handover_candidates.some(candidate => candidate.id === draft.owner)) fail('Choose a currently eligible care lead on this protected route.'); return { ...common, action: 'reassign', owner_user_id: draft.owner, note }; }
  if (['triage', 'active', 'closed'].includes(kind)) { if (kind === 'closed' && ['assessment_required', 'reporting_required'].includes(detail.case.reporting_state)) fail('Record the reporting assessment and required external report before closure.'); return { ...common, action: 'transition', status: kind, note }; }
  return { ...common, action: 'add_entry', entry_type: kind, note };
}
export function careRecoveryBody(item: OrphanedCareCase, owner: string, note: string, revision: number, commandId: string) { if (!careUuid(commandId) || revision !== item.revision || !item.candidates.some(candidate => candidate.id === owner) || note.trim().length < 20 || note.trim().length > 1000) fail('Review this exact current recovery and choose an eligible same-route lead.'); return { command_id: commandId, expected_revision: revision, owner_user_id: owner, note: note.trim() }; }
export function careTeamBody(workspace: CareWorkspace, member: string, role: string, route: string, today: string, kind: CareKind = 'child_safeguarding') { if (!among(kind, careKinds) || kind === 'learner_wellbeing' && !workspace.supports_learner_wellbeing || !workspace.can_manage_team || !workspace.candidates.some(candidate => candidate.id === member) || !among(role, careTeamRoles) || !among(route, routes) || !dates(today)) fail('Choose a current staff member, care role and protected route.'); return { user_id: member, role_kind: role, route_kind: route, valid_from: today, valid_until: null, ...(kind === 'learner_wellbeing' ? { care_kind: kind } : {}) }; }
export function careRoleAcknowledgement(value: unknown, expected: { id?: string; userId: string; revision?: number; role: string; route: string; status: string; careKind?: CareKind }) { const item = row(value); if (parseCareKind(item.care_kind) !== (expected.careKind ?? 'child_safeguarding') || !careUuid(item.id) || expected.id && item.id !== expected.id || item.user_id !== expected.userId || item.role_kind !== expected.role || item.route_kind !== expected.route || item.status !== expected.status || !positive(item.revision) || expected.revision !== undefined && item.revision !== expected.revision + 1) fail('The exact care-team change was not confirmed. Review the current team.'); }
export function careAttentionProof(href: string, detail: CareCaseDetail | null) { const route = careRoute(href); if (!route || !detail || route.caseId !== detail.case.id || route.revision !== detail.case.revision || route.params.getAll('attention_notification_id').length !== 1 || !careUuid(route.params.get('attention_notification_id'))) return null; const clean = new URLSearchParams(route.params); clean.delete('attention_notification_id'); return { notificationId: route.params.get('attention_notification_id')!, openedTarget: href, cleanHref: `/areas/care/concerns?${clean}`, key: JSON.stringify([href, detail.case.id, detail.case.revision]) }; }
