import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import type { Database } from '../database/types.js';
import { institutionLocalDate } from '../institution-activation/progressive-setup.contracts.js';

export const academicCalendarDefaultChange = z.object({
  effective_on: z.iso.date(),
  calendar_id: z.uuid().nullable(),
}).strict().nullable().optional();

type DefaultChange = z.infer<typeof academicCalendarDefaultChange>;
type CalendarDefaultFields = {
  default_calendar_id: string | null;
  next_calendar_id: string | null;
  calendar_change_on: string | null;
  calendar_change_at: Date | null;
};

export function calendarDefaultsOn<T extends CalendarDefaultFields>(row: T, now = executionNow()) {
  const { default_calendar_id, next_calendar_id, calendar_change_on, calendar_change_at, ...record } = row;
  const activated = calendar_change_at !== null && new Date(calendar_change_at).getTime() <= now.getTime();
  return { ...record, default_calendar_id: activated ? next_calendar_id : default_calendar_id,
    calendar_default_change: calendar_change_on && !activated
      ? { effective_on: calendar_change_on, calendar_id: next_calendar_id }
      : null };
}

/** Resolve at save time, so a new edit can never cancel an already effective change. */
export async function calendarDefaultWrite(
  db: Transaction<Database>, before: CalendarDefaultFields | undefined, timezone: string,
  current: string | null | undefined, change: DefaultChange, now = executionNow(),
): Promise<Partial<CalendarDefaultFields>> {
  if (current === undefined && change === undefined) return {};
  if (change && change.effective_on <= institutionLocalDate(timezone, now)) {
    throw new BadRequestException('Choose a future date for the calendar change.');
  }
  const existing = before ? calendarDefaultsOn(before, now) : undefined;
  const next = change === undefined ? existing?.calendar_default_change : change;
  const instant = change ? (await sql<{ instant: Date }>`SELECT ${change.effective_on}::date::timestamp
    AT TIME ZONE ${timezone} AS instant`.execute(db)).rows[0]!.instant : null;
  return {
    default_calendar_id: current === undefined ? existing?.default_calendar_id ?? null : current,
    next_calendar_id: next?.calendar_id ?? null,
    calendar_change_on: next?.effective_on ?? null,
    calendar_change_at: next ? instant ?? before?.calendar_change_at ?? null : null,
  };
}
