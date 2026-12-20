/** Format a finite displayed number using the reviewed regional format. */
export function workspaceNumberLabel(value: number, locale?: string | null, maximumFractionDigits = 1) {
  try { return new Intl.NumberFormat(locale ?? 'en-IN', { maximumFractionDigits }).format(value); }
  catch { return new Intl.NumberFormat('en-IN', { maximumFractionDigits }).format(value); }
}

export function countLabel(count: number, singular: string, plural = singular + 's') {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function resourceQuantityLabel(quantity: number, unit: string) {
  const label = quantity === 1 ? unit.replace(/\b(items|units|kits)$/i, plural => plural.slice(0, -1)) : unit;
  return `${quantity.toLocaleString()} ${label}`;
}

/** Older Intl implementations expose the historical IANA alias for Kolkata. */
export function workspaceTimeZoneLabel(timeZone: string) {
  return timeZone === 'Asia/Calcutta' ? 'Asia/Kolkata' : timeZone;
}

export function workspaceStatusLabel(value: string) {
  const words = value.replaceAll('_', ' ').replace(/\b(?:qr|ptm|id|csv|pdf|av)\b/gi, word => word.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function generatedPlaceCode(code: string) {
  return /^PLACE_[0-9A-F]{32}$/i.test(code);
}

export function placeCodeLabel(code: string) {
  return generatedPlaceCode(code) ? code.slice(-8).toUpperCase() : code;
}

export function staffCodeLabel(code: string) {
  return /^OPS-[0-9a-f]{32}$/i.test(code) ? "OPS-" + code.slice(-8).toUpperCase() : code;
}

export function resourceTagLabel(tag: string | null | undefined) {
  if (!tag) return '';
  const generated = /^ITEM-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{4}([a-f0-9]{8})(?:-(\d{3}))?$/i.exec(tag);
  if (!generated) return tag;
  const reference = generated[1]!.toUpperCase();
  return generated[2] ? `${reference} · Copy ${Number(generated[2])}` : reference;
}

export function personInitials(name: string) {
  const parts = name.trim().split(/\s+/u);
  while (parts.length && /^(?:dr|mr|mrs|ms|miss|prof)\.?$/iu.test(parts[0]!)) parts.shift();
  const first = parts[0], last = parts.length > 1 ? parts.at(-1) : undefined;
  return [first, last].map(part => part ? Array.from(part)[0] : '').join('').toLocaleUpperCase();
}

const zonedInstant = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/;

/** Format civil days without shifting them, and instants in the supplied campus zone. */
export function workspaceDateLabel(value: string, options: { timeZone?: string; weekday?: boolean; time?: boolean; locale?: string | null | undefined } = {}) {
  const civil = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!civil && !zonedInstant.test(value)) return value;
  const date = new Date(civil ? `${value}T12:00:00Z` : value);
  if (!Number.isFinite(date.getTime()) || civil && date.toISOString().slice(0, 10) !== value) return value;
  try {
    const day = new Intl.DateTimeFormat(options.locale ?? 'en-IN', {
      timeZone: civil ? 'UTC' : options.timeZone ?? 'UTC',
      ...(options.weekday ? { weekday: 'long' } : {}),
      day: 'numeric', month: 'short', year: 'numeric',
    }).format(date);
    const time = !civil && options.time ? workspaceClockLabel(value, options.timeZone, options.locale) : null;
    return time ? `${day} · ${time}` : day;
  } catch {
    return value;
  }
}

export function workspaceClockLabel(value: string, timeZone = 'UTC', locale?: string | null) {
  if (!zonedInstant.test(value) || !Number.isFinite(Date.parse(value))) return null;
  try {
    if (locale) return new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(value));
    const parts = new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true })
      .formatToParts(new Date(value));
    const hour = parts.find(part => part.type === 'hour')?.value;
    const minute = parts.find(part => part.type === 'minute')?.value;
    const period = parts.find(part => part.type === 'dayPeriod')?.value;
    return hour && minute && period ? `${hour}:${minute}\u00a0${period.toUpperCase()}` : null;
  } catch { return null; }
}

/** Use the workspace date style while retaining the fractional precision of evidence. */
export function workspaceEvidenceTimestampLabel(value: string, timeZone = 'UTC', locale?: string | null) {
  if (!zonedInstant.test(value) || !Number.isFinite(Date.parse(value))) return 'Time unavailable';
  const date = new Date(value);
  const fraction = /:\d{2}(\.\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] ?? '';
  try {
    const parts = new Intl.DateTimeFormat(locale ?? 'en-IN', {
      timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit', ...(locale ? {} : { hour12: true }), timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
    const hour = part('hour'), minute = part('minute'), second = part('second'), period = part('dayPeriod'), zone = part('timeZoneName');
    if (!hour || !minute || !second || !zone) return value;
    return `${workspaceDateLabel(value, { timeZone, locale })} · ${hour}:${minute}:${second}${fraction}${period ? ` ${period.toUpperCase()}` : ''} ${zone}`;
  } catch {
    return value;
  }
}
