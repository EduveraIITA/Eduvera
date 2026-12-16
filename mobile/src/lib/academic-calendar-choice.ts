import type { AcademicCalendarLabel, AcademicCalendarScope } from '../../../packages/contracts/src/academic-calendar';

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
