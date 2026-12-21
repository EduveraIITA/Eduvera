import { campusEventCursor } from './campus-event-stream';
import type { CampusEventFrame } from './campus-event-stream';

/** The owner publishes semantic refresh targets. Only allowlisted targets can
 * select cache entries. They cannot select another institution or a request URL. */
const groups: Readonly<Record<string, readonly string[]>> = {
  workspace: ['workspace'], today: ['workspace'], requests: ['workspace', 'coordination'],
  attention: ['attention', 'notifications', 'workspace'], notifications: ['notifications'],
  accommodation: ['facilities/accommodation', 'workspace'], activities: ['activities', 'schedule-planning', 'workspace'],
  'activities.catalogue': ['activities', 'schedule-planning', 'workspace'], assessments: ['assessments', 'workspace'],
  'academic-reports': ['academic-reports', 'workspace'], attendance: ['attendance', 'attendance-registers', 'activities/registers', 'workspace'],
  'attendance-model': ['attendance-model', 'attendance', 'workspace'], 'attendance-continuity': ['attendance-continuity', 'workspace'],
  calendar: ['calendar', 'campus-dates', 'workspace'], 'day-plans': ['day-plans', 'schedule-planning', 'workspace'],
  'campus-assets': ['campus-assets', 'institution-setup', 'campus-view'], 'campus-events': ['campus-events', 'workspace'],
  'campus-scenes': ['campus-scenes', 'campus-view'], 'campus-view': ['campus-view', 'campus-scenes'],
  coordination: ['coordination', 'workspace'], 'departure': ['departure', 'workspace'], transport: ['transport', 'departure', 'workspace'],
  dining: ['dining', 'workspace'], facilities: ['facilities', 'workspace'], fees: ['fees', 'workspace'],
  gate: ['gate', 'workspace'], 'gate-visits': ['gate', 'visits', 'workspace'], governance: ['governance', 'workspace'], policies: ['governance', 'workspace'],
  'institution-activation': ['onboarding', 'institution-setup', 'workspace'], 'institution-profile': ['institutions', 'institution-setup', 'workspace'],
  'learning-assignments': ['learning/assignments', 'learning/elective-changes', 'workspace'], messages: ['chat', 'notices'], notices: ['notices', 'workspace'],
  'operating-rules': ['operating-rules', 'workspace'], organization: ['organization', 'workspace'],
  people: ['people', 'staff', 'workspace'], 'people.participants': ['people', 'workspace'], resources: ['resources', 'workspace'],
  safeguarding: ['restricted-care', 'workspace'], 'restricted-care': ['restricted-care', 'workspace'],
  'staff-operations': ['staff', 'leave-requests', 'workspace'], 'staff.access': ['staff', 'people', 'workspace'], 'staff.profiles': ['staff', 'people', 'workspace'],
  'teacher-feedback': ['teacher-feedback', 'workspace'], 'teaching-sessions': ['learning/sessions', 'workspace'],
  'principal.administration': ['administration', 'institution-setup', 'workspace'], 'principal.get-started': ['onboarding', 'workspace'],
  'principal.staff': ['staff', 'workspace'], 'principal.attendance': ['attendance', 'attendance-registers', 'workspace'],
  'principal.attendance-history': ['attendance', 'attendance-registers', 'workspace'], 'teacher.attendance': ['attendance', 'attendance-registers', 'workspace'],
  'parent.attendance': ['attendance', 'attendance-registers', 'workspace'], 'student.attendance': ['attendance', 'attendance-registers', 'workspace'],
  'parent.diary': ['diary', 'workspace'], 'student.diary': ['diary', 'workspace'], 'student.eligibility': ['students', 'workspace'],
  'teacher.class_practice': ['homework', 'diary', 'workspace'], 'parent.leave': ['leave-requests', 'workspace'],
  'student.leave': ['leave-requests', 'workspace'], 'teacher.leave': ['leave-requests', 'staff', 'workspace'],
  'principal.home': ['workspace'], 'teacher.home': ['workspace'], 'parent.home': ['workspace'], 'student.home': ['workspace'],
  'principal.timetable': ['calendar', 'day-plans', 'schedule-planning', 'workspace'], 'student.timetable': ['calendar', 'day-plans', 'schedule-planning', 'workspace'],
  'parent.timetable': ['calendar', 'day-plans', 'schedule-planning', 'workspace'], 'teacher.timetable': ['calendar', 'day-plans', 'schedule-planning', 'workspace'],
};

// Native event families published before semantic refresh hints were introduced.
// Their bounded cache dependencies remain explicit during the event migration.
const familyDefaults: Readonly<Record<string, readonly string[]>> = {
  campus_assets: ['campus-assets'], campus_scenes: ['campus-scenes'], organization: ['organization'],
  gate: ['gate'], departure: ['departure'], transport: ['transport'], staff: ['staff-operations'],
  day_plan: ['day-plans'], people: ['people'], coordination: ['coordination'], diary: ['student.diary'],
  attendance: ['attendance'], notification: ['notifications'], leave: ['teacher.leave'], timetable: ['principal.timetable'],
  calendar: ['calendar'], campus_dates: ['calendar'], administration: ['principal.administration'], institution: ['institution-activation'],
  campus_event: ['campus-events'], fees: ['fees'], resources: ['resources'], facilities: ['facilities'], facility_maintenance: ['facilities'],
  accommodation: ['accommodation'], dining: ['dining'], assessment: ['assessments'], academic_report: ['academic-reports'],
  teacher_feedback: ['teacher-feedback'], notice: ['notices'], chat: ['messages'], governance: ['governance'], restricted_care: ['restricted-care'],
  learning: ['learning-assignments'], teaching_session: ['teaching-sessions'],
};
const allowedTargets = new Set(Object.values(groups).flat());

export type CampusLiveRelay = { kind: 'changes'; targets: string[] } | { kind: 'sync' | 'authority' } | { kind: 'health'; healthy: boolean };

/** Browser peers share only validated cache target names and an authority
 * change indication, never raw event payloads or identities/credentials. */
export function campusLiveRelay(value: unknown): CampusLiveRelay | null {
  const message = object(value);
  if (!message) return null;
  if (message.kind === 'sync' || message.kind === 'authority') return { kind: message.kind };
  if (message.kind === 'health' && typeof message.healthy === 'boolean') return { kind: 'health', healthy: message.healthy };
  if (message.kind !== 'changes' || !Array.isArray(message.targets) || message.targets.length > allowedTargets.size
    || !message.targets.every(target => typeof target === 'string' && allowedTargets.has(target))) return null;
  return { kind: 'changes', targets: [...new Set(message.targets as string[])] };
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function campusEventTargets(frame: CampusEventFrame, schoolId: string, namespaceId: string): string[] | null {
  const envelope = object(frame.data);
  if (!envelope || envelope.type !== frame.event || envelope.school_id !== schoolId || envelope.namespace_id !== namespaceId || typeof envelope.id !== 'string' || !frame.cursor) return null;
  const payload = object(envelope.payload);
  const explicit = Array.isArray(payload?.refresh) ? payload.refresh : [];
  const family = frame.event.split('.', 1)[0]!;
  const refresh = [...explicit, ...(Object.hasOwn(familyDefaults, family) ? familyDefaults[family]! : [])];
  const targets = new Set<string>();
  for (const hint of refresh) {
    if (typeof hint === 'string' && Object.hasOwn(groups, hint)) for (const target of groups[hint]!) targets.add(target);
  }
  return [...targets];
}

/** Query keys are existing API paths scoped by the session. Match complete
 * route segments, including school-specific routes and the notification list. */
export function campusEventMatchesQuery(queryKey: readonly unknown[], scopeKey: string, schoolId: string, targets: ReadonlySet<string>): boolean {
  if (queryKey[0] !== 'campus' || queryKey[1] !== scopeKey || typeof queryKey[2] !== 'string') return false;
  const key = queryKey[2];
  if (key === 'notifications') return targets.has('notifications');
  if (key === 'important-calendar') {
    if (queryKey[4] !== schoolId) return false;
    const calendarTargets: Readonly<Record<string, readonly string[]>> = {
      dates: ['calendar'], milestones: ['campus-dates'], events: ['campus-events'],
      assessments: ['assessments'], services: ['dining'], sessions: ['calendar', 'day-plans', 'schedule-planning', 'learning/sessions'],
    };
    const category = queryKey[11];
    return typeof category === 'string' && Object.hasOwn(calendarTargets, category)
      && calendarTargets[category]!.some(target => targets.has(target));
  }
  if (!key.startsWith('/api/v1/')) return false;
  let path = key.slice('/api/v1/'.length).split('?')[0]!;
  if (path.startsWith('schools/')) {
    const parts = path.split('/');
    if (parts[1] !== schoolId) return false;
    path = parts.slice(2).join('/');
  }
  for (const target of targets) {
    if (path === target || path.startsWith(`${target}/`)) return true;
  }
  return false;
}

/** A complete Workspace snapshot may already cover this committed change. */
export function campusSnapshotCovers(data: unknown, eventCursor: string | undefined): boolean {
  const snapshot = object(data), readCursor = snapshot?.read_cursor;
  if (typeof readCursor !== 'string' || !eventCursor || !campusEventCursor(readCursor) || !campusEventCursor(eventCursor)) return false;
  const readBoundary = readCursor.lastIndexOf('-'), eventBoundary = eventCursor.lastIndexOf('-');
  if (readCursor.slice(0, readBoundary) !== eventCursor.slice(0, eventBoundary)) return false;
  const readSequence = Number(readCursor.slice(readBoundary + 1)), eventSequence = Number(eventCursor.slice(eventBoundary + 1));
  return Number.isSafeInteger(readSequence) && Number.isSafeInteger(eventSequence) && readSequence >= eventSequence;
}
