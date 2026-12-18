import { sql } from 'kysely';
import type { ActivityOccurrence } from '../schedule-planning/activity.contracts.js';
import type { PlanningDb } from '../schedule-planning/activity-occurrence.engine.js';

/** The Event owner's contained class test can run during its own subject lesson.
 * Apply the same exception regardless of which schedule is being published. */
export async function eventClassTestOverlap(db: PlanningDb, schoolId: string, occurrences: ActivityOccurrence[]) {
  const ids = [...new Set(occurrences.flatMap(item => item.source === 'event' && item.context_ref ? [item.context_ref] : []))];
  const classes = new Map<string, Set<string>>();
  if(ids.length && occurrences.some(item => item.source === 'academic')) {
    const rows = (await sql<{event_id:string;class_section_id:string;subject_id:string}>`
      SELECT event.id AS event_id,audience.class_section_id,event.subject_id
      FROM campus_events event JOIN campus_event_class_sections audience
        ON audience.school_id=event.school_id AND audience.event_id=event.id
      WHERE event.school_id=${schoolId}::uuid AND event.id=ANY(${ids}::uuid[])
        AND event.event_type='class_test' AND event.subject_id IS NOT NULL
    `.execute(db)).rows;
    for(const row of rows) {
      const key = JSON.stringify([row.event_id,row.subject_id]);
      const scope = classes.get(key) ?? new Set<string>();
      scope.add(row.class_section_id);
      classes.set(key,scope);
    }
  }
  return (left:ActivityOccurrence,right:ActivityOccurrence) => {
    const event = left.source === 'event' ? left : right;
    const lesson = event === left ? right : left;
    return event.source === 'event' && lesson.source === 'academic' && lesson.context_ref !== null
      && classes.get(JSON.stringify([event.context_ref,lesson.subject_id]))?.has(lesson.context_ref) === true
      && event.starts_at >= lesson.starts_at && event.ends_at <= lesson.ends_at;
  };
}
