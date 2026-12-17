import { BadRequestException } from "@nestjs/common";
import { sql } from "kysely";
import type { PublishedSchedulePeriodClock } from "../campus-model-core/contracts.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import type { PlanDb } from "../day-plans/contracts.js";
import type { Version } from "./contracts.js";
import { localInstantChoices } from "./shared-recurrence.js";

type DatedPeriod = {
  id: string; date: string; period_number: number; starts_at: string; ends_at: string;
  timezone: string; campus_id: string | null; campus_status: string | null; today: string;
};

/** Called under the schedule and campus locks, before a draft becomes effective. */
export async function retainRecurringOperatingClocks(db: PlanDb, version: Version, now: Date) {
  const { rows } = await sql<DatedPeriod>`
    SELECT period.id,day::date::text AS date,period.period_number,period.starts_at::text,period.ends_at::text,
      clock.timezone,COALESCE(room_campus.id,home.id) AS campus_id,
      COALESCE(room_campus.status,home.status) AS campus_status,
      (${now}::timestamptz AT TIME ZONE clock.timezone)::date::text AS today
    FROM schedule_periods period
    JOIN schools school ON school.id=${version.school_id}::uuid
    CROSS JOIN LATERAL generate_series(${version.starts_on}::date,${version.ends_on}::date,interval '1 day') day
    LEFT JOIN campus_spaces room ON room.id=period.space_id AND room.school_id=school.id
    LEFT JOIN institution_campuses room_campus ON room_campus.id=room.campus_id AND room_campus.school_id=school.id
    LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`, sql`${version.class_section_id}`, { date: sql`day::date` })}) home ON period.space_id IS NULL
    CROSS JOIN LATERAL (SELECT COALESCE(room_campus.timezone,home.timezone,school.timezone) AS timezone) clock
    WHERE period.version_id=${version.id}::uuid AND period.weekday=extract(isodow FROM day)
    ORDER BY day,period.period_number
  `.execute(db);
  const byPeriod = new Map<string, Record<string, PublishedSchedulePeriodClock>>();
  for (const row of rows) {
    if (row.campus_status && row.campus_status !== "active") {
      throw new BadRequestException(`Review the campus for period ${row.period_number} on ${row.date} before publishing.`);
    }
    if (row.date <= row.today) {
      throw new BadRequestException(`Period ${row.period_number} on ${row.date} must start after today in ${row.timezone}. Use Daily Plan for today's changes.`);
    }
    const start = localInstantChoices(row.date, row.starts_at, row.timezone);
    const end = localInstantChoices(row.date, row.ends_at, row.timezone);
    if (start.length !== 1 || end.length !== 1 || start[0]! >= end[0]!) {
      throw new BadRequestException(`Period ${row.period_number} on ${row.date} does not have one unambiguous time in ${row.timezone}. Review the period time before publishing.`);
    }
    const clocks = byPeriod.get(row.id) ?? {};
    clocks[row.date] = { timezone: row.timezone, campus_id: row.campus_id, starts_at: start[0]!, ends_at: end[0]! };
    byPeriod.set(row.id, clocks);
  }
  const bindings = [...byPeriod].map(([id, clocks]) => ({ id, clocks }));
  await sql`
    UPDATE schedule_periods period SET operating_clocks=binding.clocks
    FROM jsonb_to_recordset(${JSON.stringify(bindings)}::jsonb) AS binding(id uuid,clocks jsonb)
    WHERE period.version_id=${version.id}::uuid AND period.id=binding.id
  `.execute(db);
}
