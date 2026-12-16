import type { AcademicCalendarDefaultChange } from '../../../packages/contracts/src/academic-calendar';
import { nativeCalendarValidDate } from './native-calendar';

export function validCalendarDefaultChange(value: unknown): value is AcademicCalendarDefaultChange | null {
  if (value === null) return true;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false;
  const change = value as Record<string, unknown>;
  return nativeCalendarValidDate(change.effective_on) && (change.calendar_id === null ||
    typeof change.calendar_id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(change.calendar_id));
}

export function sameCalendarDefaultChange(left: unknown, right: unknown) {
  return validCalendarDefaultChange(left) && validCalendarDefaultChange(right) &&
    left?.effective_on === right?.effective_on && left?.calendar_id === right?.calendar_id;
}
