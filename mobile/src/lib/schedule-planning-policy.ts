import type { ActivityCatalogue, ActivityPlan, ActivityPlanInput } from '../../../packages/contracts/src/wire/features/activities/api';
import type { NativePendingAction, NativePendingScope } from './native-pending-action';
import { nativeCalendarValidDate } from './native-calendar';
import { academicCoverageActionAllowed } from './academic-schedule-policy';
import { countLabel, workspaceClockLabel, workspaceDateLabel } from './workspace-labels';
import { academicCalendarChoiceLabel } from './academic-calendar-choice';

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
export const scheduleActivityRoot = (school: string) => `/api/v1/schools/${encodeURIComponent(school)}/activities`;
const fields = ['title', 'purpose', 'description', 'timezone', 'starts_on', 'ends_on', 'recurrence', 'weekdays', 'starts_at', 'ends_at', 'end_day_offset', 'space_id', 'person_ids', 'group_ids', 'lead_person_id', 'recorder_person_id', 'reviewer_person_id', 'attendance_mode', 'class_section_id', 'term_id', 'subject_id', 'offering_id', 'lab_batch_id', 'location_kind', 'location_label', 'location_url'] as const;
export function scheduleActivityFields(plan: ActivityPlanInput): ActivityPlanInput { return Object.fromEntries(fields.map(key => [key, plan[key]])) as unknown as ActivityPlanInput; }

export function activityTeachingPeriods(catalogue: ActivityCatalogue, classId: string | null) {
  const selected = catalogue.classes.find(item => item.id === classId);
  if (!selected) return [];
  return selected.academic_year === undefined ? catalogue.terms : catalogue.terms.filter(term =>
    term.academic_year === selected.academic_year && term.calendar_id === selected.calendar_id);
}

export function activityTeachingPeriodLabel(period: ActivityCatalogue['terms'][number]) {
  return period.academic_year === undefined ? period.label
    : academicCalendarChoiceLabel({ ...period, name: period.label, academic_year: period.academic_year });
}

export function activityClassChoiceLabel(candidate: ActivityCatalogue['classes'][number]) {
  return candidate.academic_year === undefined ? candidate.label
    : academicCalendarChoiceLabel({ ...candidate, name: candidate.label, academic_year: candidate.academic_year });
}
/** Present the saved civil dates without implying an open-ended series ends on its first day. */
export function scheduleActivityDateRange(plan: Pick<ActivityPlanInput, 'starts_on' | 'ends_on' | 'recurrence'>, locale?: string | null): string {
  const first = workspaceDateLabel(plan.starts_on, { locale });
  if (plan.recurrence === 'weekly' && !plan.ends_on) return `From ${first}`;
  return plan.ends_on && plan.ends_on !== plan.starts_on ? `${first} – ${workspaceDateLabel(plan.ends_on, { locale })}` : first;
}

/** Format the reviewed wall clock without moving it to the operator's zone. */
export function scheduleActivityTimeRange(plan: Pick<ActivityPlanInput, 'starts_at' | 'ends_at' | 'end_day_offset' | 'timezone'>, locale?: string | null) {
  const time = (value: string) => locale ? workspaceClockLabel(`2000-01-01T${value}:00Z`, 'UTC', locale) ?? value : value;
  return `${time(plan.starts_at)} – ${time(plan.ends_at)}${plan.end_day_offset ? ' next day' : ''} · ${plan.timezone}`;
}

export function scheduleActivityReviewLocale(plan: Pick<ActivityPlanInput, 'space_id' | 'offering_id'>, catalogue: ActivityCatalogue) {
  return catalogue.spaces.find(space => space.id === plan.space_id)?.format_locale
    ?? catalogue.offerings?.find(offering => offering.id === plan.offering_id)?.academic_context?.programme_format_locale
    ?? catalogue.institution_locale;
}

export function scheduleActivityRecurrence(plan: Pick<ActivityPlanInput, 'recurrence' | 'weekdays'>): string {
  if (plan.recurrence === 'once') return 'Once';
  if (plan.recurrence !== 'weekly') return 'Repeat details unavailable';
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  if (!plan.weekdays.length || plan.weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) return 'Weekly · days unavailable';
  return `Weekly · ${plan.weekdays.map(day => names[day - 1]).join(', ')}`;
}

/** Describe the selected location without revealing a joining link in a summary. */
export function scheduleActivityLocation(plan: Pick<ActivityPlan, 'location_kind' | 'space_id' | 'space_label' | 'location_label' | 'location_url'>, spaces: ActivityCatalogue['spaces']): string {
  const label = plan.location_label?.trim(), hasLink = !!plan.location_url?.trim();
  if (plan.location_kind === 'online') return ['Online', label, hasLink ? 'link provided' : !label ? 'details unavailable' : ''].filter(Boolean).join(' · ');
  if (plan.location_kind === 'off_site') return label ? `Off site · ${label}` : 'Off site · details unavailable';
  if (plan.space_id) {
    const room = plan.space_label || spaces.find(space => space.id === plan.space_id)?.label || 'Campus place unavailable';
    return plan.location_kind === 'on_campus' && hasLink ? `Hybrid · ${room} · link provided` : room;
  }
  if (plan.location_kind === 'on_campus') return 'Campus place not selected';
  return label || 'Not specified';
}
export function scheduleActivityParticipants(plan: Pick<ActivityPlan, 'offering_id' | 'lab_batch_id' | 'lab_batch_name' | 'class_section_id' | 'person_ids' | 'group_ids'>, classes: ActivityCatalogue['classes']): string {
  if (plan.offering_id) return plan.lab_batch_id ? `Enrolled learners in ${plan.lab_batch_name ?? 'the selected lab batch'}` : 'Enrolled learners';
  const groupCount = plan.group_ids.filter(id => id !== 'class:' + plan.class_section_id).length;
  return [
    plan.class_section_id ? classes.find(item => item.id === plan.class_section_id)?.label ?? 'Selected class or batch unavailable' : '',
    plan.person_ids.length ? countLabel(plan.person_ids.length, 'person', 'people') : '',
    groupCount ? countLabel(groupCount, 'group') : '',
  ].filter(Boolean).join(' · ') || 'None selected';
}
/** A scoped course instructor stays selectable even beyond the bounded People catalogue. */
export function scheduleActivityLeadChoices(catalogue: ActivityCatalogue, offeringId?: string | null) {
  const instructor = catalogue.offerings?.find(item => item.id === offeringId)?.current_instructor;
  return [...new Map([...catalogue.people.map(person => ({id:person.id,label:person.label})), ...(instructor ? [{id:instructor.person_id,label:instructor.name}] : [])].map(person => [person.id,person])).values()];
}
/** Older servers accept only institution time for configured courses. */
export function scheduleCourseFixedZone(plan: Pick<ActivityPlanInput, 'space_id' | 'location_kind'>, catalogue: ActivityCatalogue) {
  if (!catalogue.supports_scoped_course_clocks) return catalogue.timezone;
  if (plan.space_id) return catalogue.spaces.find(space => space.id === plan.space_id)?.timezone;
  if (plan.location_kind === 'online' || plan.location_kind === 'off_site') return null;
  return catalogue.timezone;
}

export function scheduleSameZone(a: string, b: string) {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: a }).resolvedOptions().timeZone
      === new Intl.DateTimeFormat('en', { timeZone: b }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
}

export function scheduleActivityInput(plan: ActivityPlanInput, catalogue: ActivityCatalogue): ActivityPlanInput {
  if (!catalogue.can_manage) throw new Error('You no longer have permission to plan activities.');
  if (!plan.title.trim() || plan.title.trim().length > 160) throw new Error('Enter an activity title of up to 160 characters.');
  if (plan.description.length > 1000) throw new Error('Keep the description within 1,000 characters.');
  if (!catalogue.purposes.includes(plan.purpose)) throw new Error('Choose an available activity type.');
  try { new Intl.DateTimeFormat('en', { timeZone: plan.timezone }); } catch { throw new Error('Choose a valid IANA time zone.'); }
  if (!nativeCalendarValidDate(plan.starts_on) || plan.ends_on !== null && (!nativeCalendarValidDate(plan.ends_on) || plan.ends_on < plan.starts_on)) throw new Error('Choose a valid activity date range.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.starts_at) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.ends_at) || plan.end_day_offset === 0 && plan.ends_at <= plan.starts_at || plan.end_day_offset === 1 && plan.ends_at > plan.starts_at) throw new Error('Choose a valid interval of up to 24 hours. Use Ends next day for overnight work.');
  if (!['once', 'weekly'].includes(plan.recurrence) || plan.recurrence === 'weekly' && !plan.weekdays.length || plan.weekdays.some(day => !Number.isSafeInteger(day) || day < 1 || day > 7) || new Set(plan.weekdays).size !== plan.weekdays.length) throw new Error('Choose the repeating weekdays.');
  if (plan.recurrence === 'once' && plan.ends_on && plan.ends_on !== plan.starts_on) throw new Error('One-time activity uses one starting date; overnight timing is separate.');
  if (plan.person_ids.length > 500 || plan.group_ids.length > 50 || new Set(plan.person_ids).size !== plan.person_ids.length || new Set(plan.group_ids).size !== plan.group_ids.length || plan.person_ids.some(id => !catalogue.people.some(person => person.id === id)) || plan.group_ids.some(id => !catalogue.groups.some(group => group.id === id))) throw new Error('Review the current participant and group choices.');
  if (plan.lab_batch_id && (!catalogue.supports_course_lab_batches || !plan.offering_id ||
      !catalogue.groups.some(group => group.kind === 'group' && group.id === 'group:' + plan.lab_batch_id))) {
    throw new Error('Choose a current group for this course lab batch.');
  }
  if (plan.offering_id) {
    const offering = catalogue.offerings?.find(item => item.id === plan.offering_id);
    if (!offering || plan.purpose !== 'teaching' || plan.class_section_id || plan.term_id || plan.subject_id || plan.person_ids.length || plan.group_ids.length) throw new Error('Choose one current learning group or course for teaching. Its dated enrollment supplies the roster; additional people, groups or class context cannot be mixed in.');
    if (plan.lab_batch_id && !offering.academic_context) throw new Error('Set up the course term before choosing a lab batch.');
    if (offering.academic_context) {
      const expectedZone = scheduleCourseFixedZone(plan, catalogue);
      if (expectedZone === undefined) throw new Error('Refresh the selected campus place and its time zone.');
      if (expectedZone && !scheduleSameZone(plan.timezone, expectedZone)) {
        throw new Error(`Use the ${plan.space_id && catalogue.supports_scoped_course_clocks ? 'selected campus' : 'institution'} time zone (${expectedZone}).`);
      }
      if (plan.starts_on < offering.academic_context.starts_on || !plan.ends_on || plan.ends_on > offering.academic_context.ends_on) throw new Error('Keep course sessions inside the course term and choose the last date.');
    }
  }
  if (!plan.person_ids.length && !plan.group_ids.length && !plan.class_section_id && !plan.offering_id && !(plan.attendance_mode === 'none' && plan.space_id)) throw new Error('Choose a course, people, a group or a place reservation without attendance.');
  for (const [id, choices] of [[plan.space_id, catalogue.spaces], [plan.lead_person_id, scheduleActivityLeadChoices(catalogue,plan.offering_id)], [plan.recorder_person_id, catalogue.recorders], [plan.reviewer_person_id, catalogue.reviewers], [plan.class_section_id, catalogue.classes], [plan.term_id, catalogue.terms], [plan.subject_id, catalogue.subjects]] as const) if (id && !choices.some(choice => choice.id === id)) throw new Error('A selected person, place or academic context is no longer available.');
  if (Boolean(plan.class_section_id) !== Boolean(plan.term_id) || plan.subject_id && !plan.class_section_id || plan.class_section_id && plan.purpose !== 'teaching') throw new Error('Academic teaching needs the exact class and term. Other purposes may select a class as a participant group.');
  if (plan.class_section_id) {
    const term = activityTeachingPeriods(catalogue, plan.class_section_id).find(item => item.id === plan.term_id);
    if (!term || plan.starts_on < term.starts_on || (plan.ends_on ?? plan.starts_on) > term.ends_on || (plan.recurrence === 'weekly' && !plan.ends_on)) {
      throw new Error('Choose a teaching period from this class’s calendar and keep the dates within it.');
    }
  }
  if (!['none', 'roll_call'].includes(plan.attendance_mode) || plan.attendance_mode === 'roll_call' && (!plan.recorder_person_id || !plan.reviewer_person_id)) throw new Error('Choose the authorized attendance recorder and reviewer.');
  if (plan.location_kind === 'on_campus' && !plan.space_id || plan.location_kind === 'off_site' && !plan.location_label?.trim() || plan.location_kind === 'online' && !plan.location_label?.trim() && !plan.location_url?.trim()) throw new Error('Choose a place or describe the online or off-site location.');
  if (plan.location_url) { try { const url = new URL(plan.location_url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(); } catch { throw new Error('Use an HTTP or HTTPS joining link without embedded credentials.'); } }
  return scheduleActivityFields({ ...plan, title: plan.title.trim(), description: plan.description.trim(), weekdays: plan.recurrence === 'once' ? [] : plan.weekdays, ends_on: plan.recurrence === 'once' ? plan.starts_on : plan.ends_on });
}
export function validScheduleActivity(value: unknown, school: string, id?: string): value is ActivityPlan & { school_id: string } {
  const plan = object(value); return !!plan && uuid(plan.id) && (!id || plan.id === id) && plan.school_id === school && Number.isSafeInteger(plan.revision) && Number(plan.revision) > 0 && ['draft', 'published', 'cancelled', 'discarded'].includes(String(plan.state)) && ['activity', 'academic'].includes(String(plan.source)) && typeof plan.title === 'string' && nativeCalendarValidDate(plan.starts_on) && Array.isArray(plan.person_ids) && Array.isArray(plan.group_ids) && Array.isArray(plan.weekdays);
}
export function scheduleActivityRefreshPath(value: unknown, action: NativePendingAction) {
  const root = scheduleActivityRoot(action.scope.schoolId) + '/plans', path = action.endpoint, creating = path === root, match = new RegExp(`^${root}/([0-9a-f-]{36})(?:/(publish|cancel|revise|discard))?$`, 'i').exec(path);
  const revise = match?.[2] === 'revise', id = creating || revise ? action.clientId : match?.[1], body = action.payload.kind === 'json' ? object(JSON.parse(action.payload.body)) : null;
  if (!id || !body || !validScheduleActivity(value, action.scope.schoolId, id) || value.source !== 'activity' || value.state !== (match?.[2] === 'publish' ? 'published' : match?.[2] === 'cancel' ? 'cancelled' : match?.[2] === 'discard' ? 'discarded' : 'draft') || value.revision !== (creating || revise ? 1 : Number(body.expected_revision) + 1) || revise && value.replaces_version_id !== match?.[1]) throw new Error('The activity receipt did not match this retained action.');
  if ((!match?.[2] && Object.hasOwn(body, 'lab_batch_id') && value.lab_batch_id !== body.lab_batch_id)) {
    throw new Error('The saved lab batch did not match the reviewed selection.');
  }
  if (!match?.[2] && ['class_section_id', 'term_id'].some(key => Object.hasOwn(body, key) && value[key as 'class_section_id' | 'term_id'] !== body[key])) {
    throw new Error('The saved teaching context did not match the reviewed class and period.');
  }
  if (creating && value.revision !== 1 || revise && value.revision !== 1) throw new Error('The new activity draft receipt has an unexpected revision.');
  return `${root}/${id}`;
}

/** Shared-journal boundary for the existing Activity, academic and Daily Plan owners. */
export function nativeScheduleAuthoringAllowed(record: NativePendingAction, scope: NativePendingScope): boolean {
  if(record.source?.kind==='academic_coverage_response')return academicCoverageActionAllowed(record,scope);
  try {
    if (record.domain !== 'schedule' || record.payload.kind !== 'json' || !record.source) return false;
    const body = object(JSON.parse(record.payload.body)), source = record.source, read = new URL(record.refreshPath, 'https://thatcampus.invalid');
    if (!body || read.origin !== 'https://thatcampus.invalid' || !Number.isSafeInteger(source.revision) || source.revision < 0) return false;
    const exactKey = record.replayPolicy === 'same_request' && body.idempotency_key === record.clientId;
    const revision = () => Number.isSafeInteger(body.expected_revision) && Number(body.expected_revision) > 0 && body.expected_revision === source.revision;
    const activity = scheduleActivityRoot(scope.schoolId), plans = activity + '/plans';
    if (record.endpoint === plans || record.endpoint.startsWith(plans + '/')) {
      if (!exactKey || 'school_id' in body || source.kind !== 'activity_plan') return false;
      const creating = record.endpoint === plans, match = new RegExp(`^${plans}/([0-9a-f-]{36})(?:/(publish|cancel|revise|discard))?$`, 'i').exec(record.endpoint);
      if (creating ? record.method !== 'POST' || source.sourceId !== scope.schoolId || source.revision !== 0 : !match || !uuid(match[1]) || source.sourceId !== match[1] || !revision() || record.method !== (match[2] ? 'POST' : 'PUT')) return false;
      if (Object.hasOwn(body, 'lab_batch_id') && (match?.[2] ||
          body.lab_batch_id !== null && (!uuid(body.lab_batch_id) || !uuid(body.offering_id)))) return false;
      const newId = creating || match?.[2] === 'revise', expectedRead = `${plans}/${newId && record.phase === 'accepted' ? record.clientId : creating ? record.clientId : match?.[1]}`;
      if (read.search || (read.pathname !== expectedRead && !(creating && record.phase !== 'accepted' && read.pathname === activity + '/catalogue'))) return false;
      return true;
    }
    if (record.endpoint.startsWith('/api/v1/day-plans')) {
      if (!exactKey || body.school_id !== scope.schoolId || source.kind !== 'day_plan' || record.method !== 'POST') return false;
      const creating = record.endpoint === '/api/v1/day-plans', match = /^\/api\/v1\/day-plans\/([0-9a-f-]{36})\/(save|publish|discard)$/i.exec(record.endpoint);
      if (creating ? source.sourceId !== scope.schoolId || source.revision !== 0 || !uuid(body.class_section_id) || !nativeCalendarValidDate(body.date) : !match || source.sourceId !== match[1] || !revision()) return false;
      if (read.searchParams.getAll('school_id').length !== 1 || read.searchParams.get('school_id') !== scope.schoolId) return false;
      if (creating && record.phase !== 'accepted' && read.pathname === '/api/v1/day-plans/options') return read.searchParams.get('date') === body.date && [...read.searchParams.keys()].every(key => ['school_id', 'date'].includes(key));
      return /^\/api\/v1\/day-plans\/[0-9a-f-]{36}$/i.test(read.pathname) && (creating || read.pathname.endsWith('/' + source.sourceId)) && [...read.searchParams.keys()].every(key => key === 'school_id');
    }
    const academicRead = read.pathname === '/api/v1/schedule-planning' && [...read.searchParams.keys()].every(key => ['term_id', 'version_id'].includes(key)) && ['term_id', 'version_id'].every(key => read.searchParams.getAll(key).length <= 1 && (!read.searchParams.has(key) || uuid(read.searchParams.get(key))));
    if (!academicRead) return false;
    if (record.endpoint.startsWith('/api/v1/schedule-planning')) {
      if (!exactKey || body.school_id !== scope.schoolId || record.method !== 'POST') return false;
      if (record.endpoint === '/api/v1/schedule-planning/years') {
        if (source.kind !== 'academic_year' || source.sourceId !== scope.schoolId || source.revision !== 0
          || typeof body.academic_year !== 'string' || !Array.isArray(body.terms) || body.terms.length < 1 || body.terms.length > 6) return false;
        if ('calendar_id' in body && !uuid(body.calendar_id)) return false;
        return body.terms.every(value => {
          const term = object(value);
          return !!term && (!('source_term_id' in term) || uuid(body.calendar_id) && typeof body.source_year === 'string' && uuid(term.source_term_id));
        });
      }
      if (record.endpoint === '/api/v1/schedule-planning/drafts') return source.kind === 'academic_schedule' && source.sourceId === scope.schoolId && source.revision === 0 && uuid(body.term_id) && uuid(body.class_section_id) && read.searchParams.get('term_id') === body.term_id;
      const match = /^\/api\/v1\/schedule-planning\/([0-9a-f-]{36})\/(save|publish|discard)$/i.exec(record.endpoint);
      return !!match && source.kind === 'academic_schedule' && source.sourceId === match[1] && revision() && (!read.searchParams.has('version_id') || read.searchParams.get('version_id') === source.sourceId);
    }
    if (source.kind === 'campus_teaching_closure') {
      if (!exactKey || body.school_id !== scope.schoolId || !uuid(body.campus_id)
        || !Number.isSafeInteger(body.expected_campus_revision) || Number(body.expected_campus_revision) < 1
        || read.searchParams.has('version_id') || !uuid(read.searchParams.get('term_id'))) return false;
      if (record.endpoint === '/api/v1/principal/calendar/closures/') {
        return record.method === 'POST' && source.sourceId === body.campus_id && source.revision === 0
          && body.term_id === read.searchParams.get('term_id')
          && nativeCalendarValidDate(body.starts_on) && nativeCalendarValidDate(body.ends_on) && body.starts_on <= body.ends_on;
      }
      const end = /^\/api\/v1\/principal\/calendar\/closures\/(\d{4}-\d{2}-\d{2})\/$/.exec(record.endpoint);
      return record.method === 'DELETE' && !!end && nativeCalendarValidDate(end[1]) && uuid(body.closure_id)
        && source.sourceId === body.closure_id && revision();
    }
    if (record.replayPolicy !== 'inspect_only' || 'idempotency_key' in body || 'command_id' in body) return false;
    if (record.endpoint === '/api/v1/principal/timetable/targets/') return record.method === 'POST' && source.kind === 'curriculum_target' && source.sourceId === body.class_section_id && body.expected_revision === source.revision && uuid(body.term_id) && uuid(body.subject_id) && read.searchParams.get('term_id') === body.term_id;
    if (record.endpoint === '/api/v1/principal/calendar/closures/') return record.method === 'POST' && source.kind === 'school_closure' && source.sourceId === scope.schoolId && source.revision === 0 && uuid(body.term_id) && read.searchParams.get('term_id') === body.term_id && nativeCalendarValidDate(body.starts_on) && nativeCalendarValidDate(body.ends_on);
    const closure = /^\/api\/v1\/principal\/calendar\/closures\/(\d{4}-\d{2}-\d{2})\/$/.exec(record.endpoint);
    return !!closure && record.method === 'DELETE' && source.kind === 'school_closure' && source.sourceId === closure[1] && nativeCalendarValidDate(closure[1]) && revision();
  } catch { return false; }
}

/** A domain-persisted conflict releases only the exact reviewed command, including after a lost response. */
export function definitiveScheduleCommandRefusal(error: unknown, action: NativePendingAction): boolean {
  if (!nativeScheduleAuthoringAllowed(action, action.scope) || action.payload.kind !== 'json') return false;
  const outer = object(error), refusal = object(object(outer?.details)?.error), fields = object(refusal?.fields);
  if (outer?.status !== 409 || refusal?.status !== 409 || refusal.code !== 'schedule_command_refused' ||
      fields?.school_id !== action.scope.schoolId || fields.actor_user_id !== action.scope.actorId ||
      fields.command_id !== action.clientId || fields.source_id !== action.source?.sourceId ||
      fields.expected_revision !== action.source?.revision) return false;
  const root = scheduleActivityRoot(action.scope.schoolId) + '/plans';
  if (action.endpoint === root) return fields.operation === 'activity.create';
  const activity = new RegExp(`^${root}/[0-9a-f-]{36}(?:/(publish|cancel|revise|discard))?$`, 'i').exec(action.endpoint);
  if (activity) return fields.operation === `activity.${activity[1] ?? 'save'}`;
  if (action.endpoint === '/api/v1/schedule-planning/drafts') return fields.operation === 'schedule.start';
  if (action.endpoint === '/api/v1/schedule-planning/years') return fields.operation === 'schedule.year';
  const academic = /^\/api\/v1\/schedule-planning\/[0-9a-f-]{36}\/(save|publish|discard)$/i.exec(action.endpoint);
  return !!academic && fields.operation === `schedule.${academic[1]}`;
}
