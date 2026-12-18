import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql, type Kysely, type Transaction, type RawBuilder } from 'kysely';
import type { Database } from '../database/types.js';

type Db = Kysely<Database> | Transaction<Database>;

export async function examVenueClock(db:Db,schoolId:string,spaceId:string,reviewed?:string,lock=false) {
  const room=(await sql<{timezone:string}>`SELECT campus.timezone FROM campus_spaces space
    JOIN institution_campuses campus ON campus.school_id=space.school_id AND campus.id=space.campus_id
    WHERE space.school_id=${schoolId}::uuid AND space.id=${spaceId}::uuid
      AND space.status='active' AND space.is_bookable AND campus.status='active'
    ${lock?sql`FOR SHARE OF space,campus`:sql``}`.execute(db)).rows[0];
  if(!room)throw new BadRequestException('Choose a current bookable examination room.');
  if(reviewed&&reviewed!==room.timezone)throw new ConflictException('The examination venue time zone changed. Review the start time in the current venue clock.');
  return room.timezone;
}

/** Earlier completed arrangements retain the actual occurrence clock. A draft
 * predating the clock review can use its currently selected venue. */
export function assessmentOperatingZone(assessment:RawBuilder<unknown>=sql`assessment`,fallback:RawBuilder<unknown>=sql`school.timezone`) {
  return sql<string>`COALESCE(${assessment}.operating_timezone,
    (SELECT footprint.timezone FROM assessment_sittings sitting_clock
      JOIN schedule_activity_occurrences footprint ON footprint.school_id=sitting_clock.school_id AND footprint.source='examination'
        AND footprint.source_ref=sitting_clock.id::text AND footprint.context_ref=sitting_clock.assessment_id
      WHERE sitting_clock.school_id=${assessment}.school_id AND sitting_clock.assessment_id=${assessment}.id
        AND footprint.starts_at=${assessment}.scheduled_at ORDER BY footprint.revision DESC,footprint.id LIMIT 1),
    (SELECT campus.timezone FROM assessment_sittings sitting_clock
      JOIN institution_campuses campus ON campus.school_id=sitting_clock.school_id AND campus.id=sitting_clock.campus_id
      WHERE sitting_clock.school_id=${assessment}.school_id AND sitting_clock.assessment_id=${assessment}.id
        AND ${assessment}.status='draft'),${fallback})`;
}

export async function readAssessmentOperatingZone(db:Db,schoolId:string,assessmentId:string) {
  return (await sql<{timezone:string}>`SELECT ${assessmentOperatingZone()} AS timezone FROM assessments assessment
    JOIN schools school ON school.id=assessment.school_id WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid`.execute(db)).rows[0]!.timezone;
}
