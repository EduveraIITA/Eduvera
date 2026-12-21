import { sql, type RawBuilder } from "kysely";
/** One once/weekly date expansion shared by source owners. It grants no person,
 * room, attendance or execution claim and never persists an occurrence. */
export function recurrenceDays(input: {
  startsOn: RawBuilder<unknown>;
  endsOn: RawBuilder<unknown>;
  from: RawBuilder<unknown>;
  until: RawBuilder<unknown>;
  weekday: RawBuilder<unknown>;
  kind: RawBuilder<unknown>;
}) {
  return sql`(SELECT candidate::date AS day FROM generate_series(GREATEST(${input.startsOn}::date,${input.from}::date-1),LEAST(COALESCE(${input.endsOn}::date,${input.until}::date),${input.until}::date),interval '1 day') candidate
    WHERE extract(isodow FROM candidate)=${input.weekday} AND(${input.kind}='weekly' OR candidate::date=${input.startsOn}::date))`;
}
const formatters = new Map<string, Intl.DateTimeFormat>();
function wallNumber(at: number, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    if (formatters.size > 128) formatters.clear();
    formatters.set(zone, formatter);
  }
  const fields = Object.fromEntries(
    formatter
      .formatToParts(new Date(at))
      .map((part) => [part.type, part.value]),
  );
  return Date.UTC(
    Number(fields.year),
    Number(fields.month) - 1,
    Number(fields.day),
    Number(fields.hour),
    Number(fields.minute),
    Number(fields.second),
  );
}
/** Return every existing instant for one declared wall time. No clock read,
 * automatic gap shift, locale parsing or fixed one-hour DST assumption. */
export function localInstantChoices(
  date: string,
  time: string,
  zone: string,
): string[] {
  const wall = Date.parse(`${date}T${time.slice(0, 5)}:00Z`),
    offsets = new Set<number>();
  for (const days of [-2, -1, 0, 1, 2]) {
    const at = wall + days * 86400000;
    offsets.add(wallNumber(at, zone) - at);
  }
  return [
    ...new Set(
      [...offsets]
        .map((offset) => wall - offset)
        .filter((at) => wallNumber(at, zone) === wall),
    ),
  ]
    .sort((a, b) => a - b)
    .map((at) => new Date(at).toISOString());
}
export function isAmbiguousLocalInstant(instant: string, zone: string) {
  const at = Date.parse(instant),
    wall = new Date(wallNumber(at, zone)).toISOString();
  return (
    localInstantChoices(wall.slice(0, 10), wall.slice(11, 16), zone).length > 1
  );
}


/** A repeated or skipped wall-clock interval can change a weekly duty even
 * when neither declared wall-clock boundary exists. Find the next offset
 * discontinuity within the caller's short, bounded reconciliation horizon. */
export function nextLocalClockDiscontinuity(at: Date, through: Date, zone: string): string | null {
  const from = Math.floor(at.getTime() / 1000), end = Math.floor(through.getTime() / 1000);
  const offset = (second: number) => wallNumber(second * 1000, zone) - second * 1000;
  let lower = from;
  const initial = offset(from);
  while (lower < end) {
    const upper = Math.min(lower + 4 * 60 * 60, end);
    if (offset(upper) === initial) { lower = upper; continue; }
    let left = lower, right = upper;
    while (right - left > 1) {
      const midpoint = Math.floor((left + right) / 2);
      if (offset(midpoint) === initial) left = midpoint;
      else right = midpoint;
    }
    return new Date(right * 1000).toISOString();
  }
  return null;
}
