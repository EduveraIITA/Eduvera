import { diningInput, diningTimeOptions } from '../../../packages/contracts/src/dining-time';
import { workspaceDateLabel } from './workspace-labels';

const pad = (value: number, width = 2) => String(value).padStart(width, '0');
export function browserCalendarDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
}
export function browserLocalDateTime(value: string | Date, timeZone?: string) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  if (timeZone) {
    try { return diningInput(date, timeZone, true).replace(/\.000$/, ''); }
    catch { return ''; }
  }
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${date.getMilliseconds() ? '.' + pad(date.getMilliseconds(), 3) : ''}`;
}

/** Minute input projection. The source instant is kept until the user edits. */
export function browserLocalMinute(value: string | Date, timeZone?: string, lowerBound = false) {
  const epoch = new Date(value).getTime();
  if (!Number.isFinite(epoch)) return '';
  const minute = lowerBound ? Math.ceil(epoch / 60_000) : Math.floor(epoch / 60_000);
  return browserLocalDateTime(new Date(minute * 60_000), timeZone).slice(0, 16);
}
export function campusTimeResolution(wallTime: string, timeZone: string, minimum?: Date, maximum?: Date) {
  try {
    const instants = diningTimeOptions(wallTime, timeZone);
    const allowed = instants.filter(instant => {
      const date = new Date(instant);
      return !(minimum && date < minimum || maximum && date > maximum);
    });
    const choices = instants.length > 1 ? allowed.map(value => {
      const occurrence = value === instants[0] ? 'Earlier occurrence' : 'Later occurrence';
      const offset = new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: 'shortOffset' })
        .formatToParts(new Date(value)).find(part => part.type === 'timeZoneName')?.value;
      return { value, label: offset ? `${occurrence} · ${offset}` : `${occurrence} · ${value.slice(11)}` };
    }) : [];
    return { instant: instants.length === 1 ? allowed[0] ?? null : null, choices };
  } catch {
    return { instant: null, choices: [] };
  }
}

/** Interpret a wall time in the chosen zone. Legacy controls default to device time. */
export function browserLocalDateTimeIso(value: string, minimum?: Date, maximum?: Date, timeZone?: string) {
  if (timeZone) {
    try {
      const [first, second] = diningTimeOptions(value, timeZone);
      if (!first || second) return null;
      const date = new Date(first);
      return (minimum && date < minimum || maximum && date > maximum) ? null : first;
    } catch { return null; }
  }
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match || !browserCalendarDay(match[1]!) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4] ?? 0) > 59) return null;
  const [year, month, day] = match[1]!.split('-').map(Number), hour = Number(match[2]), minute = Number(match[3]), second = Number(match[4] ?? 0), millisecond = Number((match[5] ?? '').padEnd(3, '0'));
  const date = new Date(0); date.setFullYear(year!, month! - 1, day!); date.setHours(hour, minute, second, millisecond);
  if (date.getFullYear() !== year || date.getMonth() !== month! - 1 || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second || minimum && date < minimum || maximum && date > maximum) return null;
  return date.toISOString();
}

export function formatCampusDateTime(value: string | Date, timeZone = 'UTC', locale?: string | null) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Time unavailable';
  try {
    const zoneName = new Intl.DateTimeFormat(locale ?? 'en-IN', { timeZone, timeZoneName: 'short' })
      .formatToParts(date).find(part => part.type === 'timeZoneName')?.value ?? timeZone;
    return `${workspaceDateLabel(date.toISOString(), { timeZone, time: true, locale })} ${zoneName}`;
  } catch { return 'Time unavailable'; }
}
