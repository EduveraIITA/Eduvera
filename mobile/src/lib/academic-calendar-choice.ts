import type { AcademicCalendarLabel, AcademicCalendarScope, AcademicGradingWindow, AcademicGradingWindowReference } from '../../../packages/contracts/src/academic-calendar';

/** An unset default inherits. Two different configured defaults require a choice. */
export function suggestAcademicCalendar(campus?: string | null, programme?: string | null) {
  return campus && programme && campus !== programme
    ? { calendarId:null, conflict:true }
    : { calendarId:programme ?? campus ?? null, conflict:false };
}

export function matchesAcademicCalendar(candidate: AcademicCalendarScope, period?: AcademicCalendarScope): boolean {
  // Both old references omit calendar_id. New references use null for the institution calendar.
  return !!period && candidate.academic_year === period.academic_year && candidate.calendar_id === period.calendar_id;
}

export function academicCalendarChoiceLabel(period: AcademicCalendarLabel): string {
  const nameAndYear = `${period.name} · ${period.academic_year}`;
  if (period.calendar_id === undefined) return nameAndYear;
  const calendar = period.calendar_name ?? (period.calendar_id === null ? 'Institution calendar' : 'Academic calendar');
  return `${nameAndYear} · ${calendar}`;
}

export function gradingWindowSnapshot(period: AcademicGradingWindowReference, timeZone: string): AcademicGradingWindow {
  return {
    period_id: period.id, revision: period.revision, name: period.name,
    starts_on: period.starts_on, ends_on: period.ends_on, time_zone: timeZone,
  };
}

const gradingWindowKeys = ['period_id', 'revision', 'name', 'starts_on', 'ends_on', 'time_zone'] as const;
const civilDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export function isGradingWindow(value: unknown): value is AcademicGradingWindow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === gradingWindowKeys.length
    && typeof item.period_id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.period_id)
    && Number.isSafeInteger(item.revision) && Number(item.revision) > 0
    && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 120
    && typeof item.time_zone === 'string' && item.time_zone.length > 0 && item.time_zone.length <= 80
    && civilDay(item.starts_on) && civilDay(item.ends_on) && item.starts_on <= item.ends_on;
}

export function matchesGradingWindow(received: unknown, requested: unknown) {
  if (requested === undefined || requested === null) return received == null;
  return isGradingWindow(received) && isGradingWindow(requested) && gradingWindowKeys.every(key => received[key] === requested[key]);
}
