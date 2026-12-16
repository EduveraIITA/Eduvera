import type { CourseWeeklyContactHours, LearningOfferingAcademicInput, LearningOfferingAcademicReferences } from '../../../packages/contracts/src/wire/features/learning/offeringApi';

export const contactHourTypes = [
  ['lecture', 'Lecture hours'], ['tutorial', 'Tutorial hours'], ['practical', 'Practical hours'],
] as const;
type ContactHoursDraft = Record<keyof CourseWeeklyContactHours, string>;
export type CourseContextDraft = {
  term: string; subject: string; code: string; credits: string; programme: string; programmeId?: string;
  calendarId?: string;
  contactHours?: ContactHoursDraft | undefined;
};

export function courseCalendarId(draft: CourseContextDraft, references: LearningOfferingAcademicReferences | undefined) {
  const period = references?.terms.find(term => term.id === draft.term);
  return draft.calendarId ?? (period ? period.calendar_id ?? '' :
    references?.programmes?.find(programme => programme.id === draft.programmeId)?.default_calendar_id ?? '');
}

export function courseTeachingPeriods(draft: CourseContextDraft, references: LearningOfferingAcademicReferences | undefined) {
  const periods = references?.terms ?? [];
  if (!references?.named_calendars?.length) return periods;
  const calendarId = courseCalendarId(draft, references);
  return periods.filter(term => (term.calendar_id ?? '') === calendarId);
}
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function courseContextDraft(source?: LearningOfferingAcademicInput | null): CourseContextDraft {
  const hours = source?.contact_hours;
  return { term: source?.term_id ?? '', subject: source?.subject_id ?? '', code: source?.course_code ?? '', credits: source ? String(source.credits) : '', programme: source?.programme_key ?? '', ...(source?.programme_id ? { programmeId: source.programme_id } : {}),
    ...(hours ? { contactHours: { lecture: String(hours.lecture), tutorial: String(hours.tutorial), practical: String(hours.practical) } } : {}) };
}

export function weeklyContactHours(draft: ContactHoursDraft | undefined): CourseWeeklyContactHours | null {
  if (!draft || contactHourTypes.every(([kind]) => !draft[kind].trim())) return null;
  const number = (kind: keyof CourseWeeklyContactHours) => {
    const raw = draft[kind].trim();
    if (!raw) return 0;
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || Number(raw) > 168) throw new Error('Enter weekly hours from 0 to 168 using up to two decimal places.');
    return Number(raw);
  };
  const hours = { lecture: number('lecture'), tutorial: number('tutorial'), practical: number('practical') };
  if (Math.round(hours.lecture * 100) + Math.round(hours.tutorial * 100) + Math.round(hours.practical * 100) > 16800) {
    throw new Error('Weekly contact hours cannot exceed 168 in total.');
  }
  return hours;
}

export function courseContactHoursLabel(hours: CourseWeeklyContactHours, locale?: string | null) {
  const format = (value: number) => academicNumberLabel(value, locale);
  return `${format(hours.lecture)} lecture · ${format(hours.tutorial)} tutorial · ${format(hours.practical)} practical`;
}

export function academicNumberLabel(value: number, locale?: string | null) {
  if (!locale) return String(value);
  try { return new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(value); }
  catch { return String(value); }
}

/** The optional course binding reuses current catalogue identities. Membership
 * dates remain with the offering's enrollment owner. */
export function courseContextInput(draft: CourseContextDraft, references: LearningOfferingAcademicReferences | undefined): LearningOfferingAcademicInput {
  if (!references || courseTeachingPeriods(draft, references).filter(item => item.id === draft.term).length !== 1 || references.subjects.filter(item => item.id === draft.subject).length !== 1) throw new Error('Choose a current term and subject for this course.');
  const courseCode = draft.code.trim().toUpperCase(), programme = draft.programme.trim().toUpperCase();
  if (courseCode.length < 2 || courseCode.length > 80) throw new Error('Use a course code from 2 to 80 characters.');
  if (!/^\d+(?:\.\d{1,4})?$/.test(draft.credits.trim()) || !Number.isFinite(Number(draft.credits)) || Number(draft.credits) <= 0 || Number(draft.credits) > 1000) throw new Error('Enter course credits above zero and at most 1000, using up to four decimal places.');
  if (programme && (programme.length < 2 || programme.length > 80)) throw new Error('Use a programme key from 2 to 80 characters, or leave it empty.');
  const selected = draft.programmeId ? references.programmes?.find(item => item.id === draft.programmeId) : undefined;
  if (draft.programmeId && (!selected || selected.code !== programme)) throw new Error('Choose a current programme from this institution.');
  const hours = weeklyContactHours(draft.contactHours);
  if (hours && !references.supports_contact_hours) throw new Error('Weekly contact hours require an updated campus service.');
  return { term_id: draft.term, subject_id: draft.subject, course_code: courseCode, credits: Number(draft.credits), programme_key: programme || null, ...(references.programmes ? { programme_id: selected?.id ?? null } : {}),
    ...(references.supports_contact_hours ? { contact_hours: hours } : {}) };
}

/** Mutation acceptance is checked against the retained input, not whatever is
 * subsequently visible in the current course catalogue. */
export function courseContextMatches(actual: unknown, expected: unknown): boolean {
  const a = object(actual), e = object(expected);
  const matchesHours = () => {
    if (!e || !Object.hasOwn(e, 'contact_hours')) return true;
    if (e.contact_hours === null) return a?.contact_hours === null;
    const actualHours = object(a?.contact_hours), expectedHours = object(e.contact_hours);
    return !!actualHours && !!expectedHours && Object.keys(actualHours).length === contactHourTypes.length &&
      contactHourTypes.every(([kind]) => actualHours[kind] === expectedHours[kind]);
  };
  return !!a && !!e && matchesHours() && ['term_id', 'subject_id', 'course_code', 'credits', 'programme_key'].every(key => a[key] === e[key]) && (!Object.hasOwn(e, 'programme_id') || a.programme_id === e.programme_id) && typeof a.credits === 'number' && Number.isFinite(a.credits) && a.credits > 0;
}
