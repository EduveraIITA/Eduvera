import { BadRequestException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import type { AcademicTeachingPeriodReference } from "../../../packages/contracts/src/academic-calendar.js";
import type { Database } from "../database/types.js";

export function namedAcademicCalendarOptions(db: Kysely<Database>, schoolId: string) {
  return db.selectFrom('academic_calendars').select(['id', 'name']).where('school_id', '=', schoolId)
    .orderBy('name').orderBy('id').execute();
}

export async function validateNamedCalendarDefault(db: Transaction<Database>, schoolId: string, calendarId?: string | null) {
  if (calendarId && !await db.selectFrom('academic_calendars').select('id').where('school_id', '=', schoolId)
    .where('id', '=', calendarId).forKeyShare().executeTakeFirst()) {
    throw new BadRequestException('Choose an academic calendar in this institution.');
  }
}

export function sameTeachingCalendar(classAlias: string, periodAlias: string) {
  return sql`${sql.ref(`${periodAlias}.school_id`)}=${sql.ref(`${classAlias}.school_id`)}
    AND ${sql.ref(`${periodAlias}.academic_year`)}=${sql.ref(`${classAlias}.academic_year`)}
    AND ${sql.ref(`${periodAlias}.calendar_id`)} IS NOT DISTINCT FROM ${sql.ref(`${classAlias}.calendar_id`)}
    AND ${sql.ref(`${periodAlias}.period_kind`)}='teaching'`;
}

export async function teachingPeriodReferences(db: Kysely<Database>, schoolId: string, activeOnly: boolean) {
  return (await sql<AcademicTeachingPeriodReference>`
    SELECT term.id,term.name,term.academic_year,term.starts_on::text,term.ends_on::text,
      term.calendar_id,calendar.name AS calendar_name
    FROM academic_terms term
    LEFT JOIN academic_calendars calendar ON calendar.school_id=term.school_id AND calendar.id=term.calendar_id
    WHERE term.school_id=${schoolId}::uuid AND term.period_kind='teaching'
      ${activeOnly ? sql`AND term.is_active` : sql``}
    ORDER BY term.starts_on DESC,term.id`.execute(db)).rows;
}
