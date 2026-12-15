import { sql } from "kysely";
import type { DayPlanTermIssue } from "../../../packages/contracts/src/wire/features/campusTermWindows.js";
import { latestCampusTermDates } from "../schedule-planning/campus-term-window-source.js";
import type { Plan, PlanDb, PlanPeriod } from "./contracts.js";
import type { ScheduleRow } from "./schedule.js";

/** Existing periods may keep their scheduled time and place, even if coverage,
 * materials or labels change. Restoring a cancellation is a new commitment. */
function carriesPublishedPeriod(prior: ScheduleRow, next: PlanPeriod, termId: string) {
  return prior.term_id === termId && !prior.cancelled &&
    prior.period_number === next.period_number && prior.slot_type === next.slot_type &&
    prior.starts_at.slice(0, 5) === next.starts_at.slice(0, 5) && prior.ends_at.slice(0, 5) === next.ends_at.slice(0, 5) &&
    (prior.space_id ?? null) === (next.space_id ?? null) && (prior.subject_id ?? null) === (next.subject_id ?? null) &&
    (prior.subject_id !== null || prior.title === next.title);
}

export async function dayPlanTermIssues(db: PlanDb, plan: Plan, draft: readonly PlanPeriod[],
  published: readonly ScheduleRow[], publishing = false): Promise<DayPlanTermIssue[]> {
  const newPeriods = draft.filter(row => !row.cancelled && row.slot_type !== "break" &&
    !published.some(prior => carriesPublishedPeriod(prior, row, plan.term_id)));
  if (!newPeriods.length) return [];

  const identities = newPeriods.map(({ period_number, space_id }) => ({ period_number, space_id: space_id ?? null }));
  return (await sql<DayPlanTermIssue>`
    WITH plan_term AS MATERIALIZED (
      SELECT term.school_id,term.id,term.starts_on,term.ends_on
      FROM academic_terms term WHERE term.school_id=${plan.school_id}::uuid AND term.id=${plan.term_id}::uuid
      ${publishing ? sql`FOR SHARE` : sql``}
    )
    SELECT period.period_number,
      CASE WHEN ${plan.date}::date NOT BETWEEN term.starts_on AND term.ends_on THEN NULL ELSE campus.name END AS campus_name,
      CASE WHEN ${plan.date}::date NOT BETWEEN term.starts_on AND term.ends_on THEN term.starts_on
        ELSE GREATEST(term.starts_on,window_rule.starts_on) END::text AS starts_on,
      CASE WHEN ${plan.date}::date NOT BETWEEN term.starts_on AND term.ends_on THEN term.ends_on
        ELSE LEAST(term.ends_on,window_rule.ends_on) END::text AS ends_on
    FROM plan_term term
    CROSS JOIN jsonb_to_recordset(${JSON.stringify(identities)}::jsonb) period(period_number integer, space_id uuid)
    LEFT JOIN campus_spaces room ON room.id=period.space_id AND room.school_id=term.school_id
    LEFT JOIN class_campus_placements placement ON period.space_id IS NULL AND placement.school_id=term.school_id
      AND placement.class_section_id=${plan.class_section_id}::uuid AND placement.is_primary
      AND placement.effective_from<=${plan.date}::date
      AND (placement.effective_until IS NULL OR placement.effective_until>=${plan.date}::date)
    LEFT JOIN institution_campuses campus ON campus.school_id=term.school_id AND campus.status='active'
      AND campus.id=COALESCE(room.campus_id,placement.campus_id)
    LEFT JOIN LATERAL (${latestCampusTermDates(sql`term.school_id`, sql`term.id`, sql`campus.id`)}) window_rule ON true
    WHERE ${plan.date}::date NOT BETWEEN GREATEST(term.starts_on,window_rule.starts_on) AND LEAST(term.ends_on,window_rule.ends_on)
    ORDER BY period.period_number`.execute(db)).rows;
}
