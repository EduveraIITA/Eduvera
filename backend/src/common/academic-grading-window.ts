import { BadRequestException, ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { Kysely, Transaction } from "kysely";
import type { AcademicGradingWindow } from "../../../packages/contracts/src/academic-calendar.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { Database } from "../database/types.js";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";

export const gradingWindowSelection = z.object({
  period_id: z.uuid(),
  revision: z.number().int().positive(),
  time_zone: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  starts_on: z.iso.date(),
  ends_on: z.iso.date(),
}).strict().refine(window => window.starts_on <= window.ends_on);

export function academicGradingWindows(db: Kysely<Database>, schoolId: string) {
  return db.selectFrom("academic_terms as period").leftJoin("academic_calendars as calendar", join => join
    .onRef("calendar.school_id", "=", "period.school_id")
    .onRef("calendar.id", "=", "period.calendar_id"))
    .select(["period.id", "period.revision", "period.name", "period.academic_year", "period.starts_on", "period.ends_on",
      "period.calendar_id", "calendar.name as calendar_name"])
    .where("period.school_id", "=", schoolId).where("period.is_active", "=", true).where("period.period_kind", "=", "grading")
    .orderBy("period.starts_on", "desc").orderBy("period.id").execute();
}

export async function reviewedGradingWindow(
  db: Transaction<Database>, schoolId: string,
  teaching: { calendar_id: string | null; academic_year: string },
  selection: z.infer<typeof gradingWindowSelection>,
): Promise<AcademicGradingWindow> {
  const window = await db.selectFrom("academic_terms as period")
    .innerJoin("schools as school", "school.id", "period.school_id")
    .select(["period.id as period_id", "period.revision", "period.name", "period.starts_on", "period.ends_on", "school.timezone as time_zone"])
    .where("period.school_id", "=", schoolId).where("period.id", "=", selection.period_id)
    .where("period.period_kind", "=", "grading").where("period.is_active", "=", true)
    .where("period.academic_year", "=", teaching.academic_year)
    .where("period.calendar_id", teaching.calendar_id === null ? "is" : "=", teaching.calendar_id)
    .forShare(["period", "school"]).executeTakeFirst();
  if (!window) throw new BadRequestException("Choose an active grading window in the same academic calendar and year.");
  if (window.revision !== selection.revision || window.time_zone !== selection.time_zone
    || window.starts_on !== selection.starts_on || window.ends_on !== selection.ends_on || window.name !== selection.name) {
    throw new ConflictException("The grading window or institution clock changed. Refresh and review it again.");
  }
  return window;
}

export function gradingWindowState(window: AcademicGradingWindow) {
  const today = institutionLocalDate(window.time_zone, executionNow());
  return today < window.starts_on ? "upcoming" : today > window.ends_on ? "past" : "open";
}
