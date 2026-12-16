import { sql, type Kysely } from "kysely";
import type { AcademicTeachingPeriodReference } from "../../../packages/contracts/src/academic-calendar.js";
import type { Database } from "../database/types.js";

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
