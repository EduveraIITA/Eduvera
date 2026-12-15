import { sql, type RawBuilder } from "kysely";
import { z } from "zod";
import type { DatabaseService } from "../database/database.service.js";

/** The dated class belongs to the institution calendar. A linked lesson room takes precedence. */
export function attendanceWorkPlaceJoin(school: RawBuilder<unknown>, section: RawBuilder<unknown>, date: RawBuilder<unknown>,
  space: RawBuilder<unknown>) {
  return sql`
    LEFT JOIN campus_spaces work_room ON work_room.school_id=${school} AND work_room.id=${space}
    LEFT JOIN class_campus_placements work_home ON ${space} IS NULL AND work_home.school_id=${school}
      AND work_home.class_section_id=${section} AND work_home.is_primary
      AND ${date} BETWEEN work_home.effective_from AND COALESCE(work_home.effective_until,'infinity'::date)
    LEFT JOIN institution_campuses work_campus ON work_campus.school_id=${school} AND work_campus.status='active'
      AND work_campus.id=CASE WHEN ${space} IS NOT NULL THEN work_room.campus_id ELSE work_home.campus_id END`;
}

export const attendanceWorkPlaceLabel = sql`NULLIF(concat_ws(' › ',work_campus.name,CASE WHEN work_campus.id IS NOT NULL THEN work_room.name END),'')`;

const completionSource = z.object({
  class_section_id: z.uuid(),
  date: z.iso.date(),
  session_id: z.uuid().nullable().optional(),
});

interface AttendanceTaskPlace {
  message_id: string;
  campus_id: string | null;
  location_label: string | null;
}

/** Input is the current recipient's already-visible Core messages from the selected workspace. */
export async function attendanceTaskPlaces(db: DatabaseService, schoolId: string,
  messages: readonly { id: string; payload: unknown }[]): Promise<AttendanceTaskPlace[]> {
  const sources = messages.flatMap(message => {
    const source = completionSource.safeParse(message.payload);
    return source.success ? [{ message_id: message.id, ...source.data }] : [];
  });
  if (!sources.length) return [];
  return (await sql<AttendanceTaskPlace>`
    SELECT source.message_id,work_campus.id AS campus_id,${attendanceWorkPlaceLabel} AS location_label
    FROM jsonb_to_recordset(${JSON.stringify(sources)}::jsonb) AS source(message_id uuid,class_section_id uuid,date date,session_id uuid)
    JOIN class_sections section ON section.school_id=${schoolId}::uuid AND section.id=source.class_section_id
    LEFT JOIN attendance_session_registers register ON register.school_id=section.school_id AND register.id=source.session_id
      AND register.class_section_id=section.id AND register.session_date=source.date
    LEFT JOIN LATERAL (
      SELECT slot.id,slot.space_id FROM effective_school_schedule_v4(section.school_id,source.date) slot
      WHERE slot.id=register.schedule_slot_id AND slot.class_section_id=section.id AND slot.term_id=register.term_id AND NOT slot.cancelled
    ) slot ON register.id IS NOT NULL
    ${attendanceWorkPlaceJoin(sql`section.school_id`, sql`section.id`, sql`source.date`, sql`slot.space_id`)}
    WHERE source.session_id IS NULL OR slot.id IS NOT NULL
  `.execute(db)).rows;
}
