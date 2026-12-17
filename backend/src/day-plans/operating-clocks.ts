import { BadRequestException } from "@nestjs/common";
import { sql } from "kysely";
import type { PublishedSchedulePeriodClock } from "../campus-model-core/contracts.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import { localInstantChoices } from "../schedule-planning/shared-recurrence.js";
import type { PlanDb, PlanPeriod } from "./contracts.js";

export async function dayPlanPeriodClocks(db: PlanDb, schoolId: string, date: string, classId: string, periods: readonly PlanPeriod[],
  retained: ReadonlyMap<number, PublishedSchedulePeriodClock> = new Map(), planningCampusId?: string | null) {
  const pending = periods.filter(period => !period.cancelled && !retained.has(period.period_number));
  const locations = [...new Set(pending.map(period => period.space_id ?? null))];
  const { rows } = await sql<{
    space_id: string | null; timezone: string; campus_id: string | null; campus_status: string | null;
  }>`
    SELECT requested.space_id,COALESCE(room_campus.timezone,planned.timezone,home.timezone,school.timezone) AS timezone,
      COALESCE(room_campus.id,planned.id,home.id) AS campus_id,
      COALESCE(room_campus.status,planned.status,home.status) AS campus_status
    FROM schools school
    CROSS JOIN unnest(${locations}::uuid[]) AS requested(space_id)
    LEFT JOIN campus_spaces room ON room.school_id=school.id AND room.id=requested.space_id
    LEFT JOIN institution_campuses room_campus ON room_campus.school_id=school.id AND room_campus.id=room.campus_id
    LEFT JOIN institution_campuses planned ON planned.school_id=school.id
      AND planned.id=${planningCampusId ?? null}::uuid AND requested.space_id IS NULL
    LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`, sql`${classId}`, { date: sql`${date}::date` })}) home
      ON requested.space_id IS NULL
    WHERE school.id=${schoolId}::uuid
  `.execute(db);
  const scopes = new Map(rows.map(row => [row.space_id, row]));
  const clocks = new Map(retained);
  for (const period of pending) {
    const scope = scopes.get(period.space_id ?? null);
    if (!scope || scope.campus_status && scope.campus_status !== "active" || period.space_id && !scope.campus_id) {
      throw new BadRequestException(`Choose an active operating campus for period ${period.period_number}.`);
    }
    const starts = localInstantChoices(date, period.starts_at, scope.timezone);
    const ends = localInstantChoices(date, period.ends_at, scope.timezone);
    if (starts.length !== 1 || ends.length !== 1 || starts[0]! >= ends[0]!) {
      throw new BadRequestException(`Period ${period.period_number} does not have one unambiguous time in ${scope.timezone}. Choose another time.`);
    }
    clocks.set(period.period_number, { timezone: scope.timezone, campus_id: scope.campus_id, starts_at: starts[0]!, ends_at: ends[0]! });
  }
  return clocks;
}

export async function campusTeachingClosureIssue(db: PlanDb, schoolId: string, date: string, periods: readonly PlanPeriod[],
  clocks: ReadonlyMap<number, PublishedSchedulePeriodClock>) {
  const sites = periods.filter(period => period.slot_type === "class" && !period.cancelled).flatMap(period => {
    const campusId = clocks.get(period.period_number)?.campus_id;
    return campusId ? [{ campusId, number: period.period_number }] : [];
  });
  if (!sites.length) return undefined;
  const closures = await db.selectFrom("campus_teaching_closures as closure")
    .innerJoin("institution_campuses as campus", join => join.onRef("campus.id", "=", "closure.campus_id")
      .onRef("campus.school_id", "=", "closure.school_id"))
    .select(["closure.campus_id", "campus.name"]).where("closure.school_id", "=", schoolId)
    .where("closure.date", "=", date).where("closure.state", "=", "published")
    .where("closure.campus_id", "in", [...new Set(sites.map(site => site.campusId))]).execute();
  const names = new Map(closures.map(closure => [closure.campus_id, closure.name]));
  const first = sites.find(site => names.has(site.campusId));
  return first && `Period ${first.number} falls on a teaching closure at ${names.get(first.campusId)}.`;
}
