import { sql, type RawBuilder } from "kysely";

type Expression = RawBuilder<unknown>;

/** Published clocks own the site, including an explicit institution fallback. */
export function teachingCampusAt(school: Expression, date: Expression, classId: Expression, spaceId: Expression, clock: Expression) {
  return sql`CASE WHEN (${clock}) IS NOT NULL THEN ((${clock})->>'campus_id')::uuid ELSE COALESCE(
    (SELECT closure_space.campus_id FROM campus_spaces closure_space
      WHERE closure_space.school_id=${school}::uuid AND closure_space.id::text=${spaceId}::text),
    (SELECT closure_placement.campus_id FROM class_campus_placements closure_placement
      WHERE closure_placement.school_id=${school}::uuid AND closure_placement.class_section_id::text=${classId}::text
        AND closure_placement.is_primary AND closure_placement.effective_from<=${date}::date
        AND (closure_placement.effective_until IS NULL OR closure_placement.effective_until>=${date}::date)
      ORDER BY closure_placement.effective_from DESC LIMIT 1)
  ) END`;
}

export function scheduleClosureAt(school: Expression, date: Expression, campus: Expression, slotType: Expression) {
  return sql`SELECT scope.institution_closed OR scope.campus_closed AS closed,
    (SELECT event.id FROM campus_model_events event
      WHERE event.school_id=${school}::uuid AND event.event_type='calendar.closure_created'
        AND event.payload->'dates' ? (${date}::date)::text
        AND ((scope.institution_closed AND event.payload->>'campus_id' IS NULL)
          OR (scope.campus_closed AND event.payload->>'campus_id'=scope.campus_id::text))
      ORDER BY event.journal_sequence DESC LIMIT 1) AS event_id
    FROM LATERAL (SELECT (${campus}) AS id) site
    CROSS JOIN LATERAL (
      SELECT site.id AS campus_id,
        EXISTS (SELECT 1 FROM school_calendar_days day
          WHERE day.school_id=${school}::uuid AND day.date=${date}::date AND NOT day.is_instructional) AS institution_closed,
        ${slotType}::text='class' AND EXISTS (SELECT 1 FROM campus_teaching_closures day
          WHERE day.school_id=${school}::uuid AND day.date=${date}::date AND day.campus_id=site.id
            AND day.state='published') AS campus_closed
    ) scope`;
}

/** Reported teaching is resolved through retained Core occurrence metadata. */
export function reportedTeachingAtCampus(school: Expression, campus: Expression, dates: Expression) {
  return sql`SELECT 1 FROM teaching_sessions session
    JOIN campus_model_schedule_occurrences occurrence ON occurrence.school_id=session.school_id
      AND occurrence.logical_occurrence_key=session.logical_key AND occurrence.occurrence_date=session.session_date
      AND occurrence.recorded_until IS NULL
    JOIN campus_model_entities period ON period.id=occurrence.period_entity_id
    LEFT JOIN campus_model_entities space ON space.id=occurrence.space_entity_id
    WHERE session.school_id=${school}::uuid AND session.source_kind='academic' AND session.state='reported'
      AND session.session_date=ANY(${dates}::date[])
      AND ${teachingCampusAt(sql`session.school_id`, sql`session.session_date`, sql`session.class_section_id`, sql`space.domain_id`,
        sql`COALESCE(period.metadata->'operating_clock',period.metadata->'operating_clocks'->session.session_date::text)`)}=${campus}::uuid`;
}
