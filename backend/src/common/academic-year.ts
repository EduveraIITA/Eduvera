import { ConflictException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { Database } from "../database/types.js";

export function normalizeAcademicYear(value: string) {
  return value.trim().replace(/[\u2010-\u2015\u2212]/gu, "-");
}

export const academicYear = z.string().transform(normalizeAcademicYear)
  .pipe(z.string().regex(/^\d{4}(?:-\d{2}(?:\d{2})?)?$/, "Enter a calendar or academic year, such as 2026 or 2026-27."));

/** Keep date, timetable, and enrollment joins on an existing cohort's key. */
export async function existingAcademicYearKey(db: Transaction<Database>, schoolId: string, year: string, calendarId: string | null = null) {
  const result = await sql<{ academic_year: string }>`
    SELECT academic_year FROM (
      SELECT academic_year FROM academic_terms WHERE school_id = ${schoolId}::uuid AND calendar_id IS NOT DISTINCT FROM ${calendarId}::uuid
      UNION
      SELECT academic_year FROM class_sections WHERE school_id = ${schoolId}::uuid AND calendar_id IS NOT DISTINCT FROM ${calendarId}::uuid
    ) cohorts
    WHERE translate(btrim(academic_year), '‐‑‒–—―−', '-------') = ${year}
    ORDER BY academic_year LIMIT 2
  `.execute(db);
  if (result.rows.length > 1) throw new ConflictException("This academic year has more than one saved spelling. Review Academic structure before adding new records.");
  return result.rows[0]?.academic_year;
}
