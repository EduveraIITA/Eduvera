import { effectiveScheduleSchema } from './workspace.contracts.js';
import { localInstantChoices, nextLocalClockDiscontinuity } from '../schedule-planning/shared-recurrence.js';
import type { OwnedMessageProjection, ResponsibilityAssignmentProjection, WorkspaceRecord, WorkspaceWorkRecord } from './workspace.contracts.js';

/** Calendar date in the selected operating zone, with no inferred time for a
 * civil date. Every caller uses the same confirmed execution clock. */
export function workspaceCivilDate(value: string | undefined | null, timeZone: string): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(instant));
  return ['year', 'month', 'day'].map(kind => parts.find(part => part.type === kind)?.value).join('-');
}

export function workspaceHorizon(localDate: string): string {
  const calendar = new Date(`${localDate}T00:00:00Z`);
  calendar.setUTCDate(calendar.getUTCDate() + 7);
  return calendar.toISOString().slice(0, 10);
}

/** Keep the full Work queue, while the daily briefing references only work
 * that is meaningfully actionable in the current operating day. Waiting never
 * enters this set. Future due dates do not become today's tasks merely because
 * the work was created today. */
export function todayPriorityIds(items: readonly WorkspaceWorkRecord[], localDate: string, timeZone: string): string[] {
  return items.filter(item => {
    if (item.direction === 'waiting') return false;
    if (item.urgency !== 'normal') return true;
    const dueDate = workspaceCivilDate(item.due_at, timeZone);
    if (dueDate && dueDate <= localDate) return true;
    if (item.occurs_at !== item.created_at && workspaceCivilDate(item.occurs_at, timeZone) === localDate) return true;
    return !dueDate && workspaceCivilDate(item.created_at, timeZone) === localDate;
  }).map(item => item.id);
}

/** Current permissions/owner semantics come from the contributing domain.
 * A real deadline may increase urgency but never weakens explicit urgency. */
export function applyWorkDeadline(item: WorkspaceWorkRecord, at: Date): WorkspaceWorkRecord {
  if (item.direction === 'waiting' || item.urgency === 'critical' || !item.due_at) return item;
  const due = Date.parse(item.due_at);
  if (!Number.isFinite(due)) return item;
  const remaining = due - at.getTime();
  if (remaining <= 0) return { ...item, urgency: 'overdue', tone: 'critical' };
  if (remaining <= 2 * 60 * 60 * 1000 && item.urgency === 'normal') return { ...item, urgency: 'due_soon', tone: 'attention' };
  return item;
}

function agendaDate(record: WorkspaceRecord, timeZone: string) {
  return workspaceCivilDate(record.starts_at, timeZone) ?? workspaceCivilDate(record.local_date, timeZone);
}

/** Domain records retain their own IDs and actual source time. Date-only
 * records sort within their day without assigning an artificial clock time. */
export function workspaceAgenda(records: readonly WorkspaceRecord[], timeZone: string): WorkspaceRecord[] {
  const unique = new Map<string, WorkspaceRecord>();
  for (const record of records) if (!unique.has(record.id)) unique.set(record.id, record);
  return [...unique.values()].sort((left, right) => {
    const a = agendaDate(left, timeZone), b = agendaDate(right, timeZone);
    if (!a || !b) {
      const warning = (record: WorkspaceRecord) => !agendaDate(record, timeZone) && (record.tone === 'attention' || record.tone === 'critical');
      if (warning(left) !== warning(right)) return warning(left) ? -1 : 1;
      if (!a && b) return 1;
      if (a && !b) return -1;
    }
    if (a && b && a !== b) return a.localeCompare(b);
    const leftTime = left.starts_at ? Date.parse(left.starts_at) : Number.NEGATIVE_INFINITY;
    const rightTime = right.starts_at ? Date.parse(right.starts_at) : Number.NEGATIVE_INFINITY;
    if (leftTime !== rightTime && !Number.isNaN(leftTime) && !Number.isNaN(rightTime)) return leftTime < rightTime ? -1 : 1;
    return left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
  });
}

export function recentWorkspaceOutcomes(records: readonly WorkspaceRecord[]): WorkspaceRecord[] {
  const unique = new Map<string, WorkspaceRecord>();
  for (const record of records) if (!unique.has(record.id)) unique.set(record.id, record);
  return [...unique.values()].sort((a, b) => (b.starts_at ?? b.source_at ?? '').localeCompare(a.starts_at ?? a.source_at ?? '') || a.id.localeCompare(b.id));
}


/** The next transition evidenced by this snapshot. The local civil-day
 * boundary is derived from the zone even when midnight is skipped by a clock
 * change. Sources with future records outside the snapshot still need their
 * own transition declarations before routine reconciliation can be retired. */
export function nextKnownWorkspaceTransition(
  at: Date, timeZone: string, agenda: readonly WorkspaceRecord[],
  work: readonly WorkspaceWorkRecord[], assignments: readonly ResponsibilityAssignmentProjection[],
  messages: readonly OwnedMessageProjection[], sourceTransition?: string | null,
): string {
  const civil = new Intl.DateTimeFormat("en-CA", { timeZone, calendar: "gregory", year: "numeric", month: "numeric", day: "numeric" });
  const now = at.getTime(), day = civil.format(at);
  let lower = now, upper = now + 36 * 60 * 60 * 1000;
  while (upper - lower > 1) {
    const midpoint = Math.floor((lower + upper) / 2);
    if (civil.format(midpoint) === day) lower = midpoint;
    else upper = midpoint;
  }
  let next = upper;
  function consider(value: string | null | undefined, offset = 0) {
    if (!value) return;
    const instant = Date.parse(value) + offset;
    if (instant > now && instant < next) next = instant;
  }
  consider(sourceTransition);
  for (const record of agenda) {
    consider(record.starts_at);
    consider(record.ends_at);
  }
  for (const item of work) {
    if (item.direction !== 'waiting' && item.urgency === 'normal') consider(item.due_at, -2 * 60 * 60 * 1000);
    consider(item.due_at);
  }
  const dutyZones = new Set<string>();
  const dutyWallTimes = new Set<string>();
  for (const assignment of assignments) {
    consider(assignment.effective_from);
    consider(assignment.effective_until);
    const parsed = effectiveScheduleSchema.safeParse(assignment.effective_schedule);
    if (!parsed.success) continue;
    const schedule = parsed.data, zone = schedule.time_zone;
    if (!dutyZones.has(zone)) {
      dutyZones.add(zone);
      consider(nextLocalClockDiscontinuity(at, new Date(upper), zone));
    }
    const local = workspaceCivilDate(at.toISOString(), zone);
    if (!local) continue;
    // The selected campus's next civil midnight is at most 36 hours away.
    // Three local dates cover that bound in the duty's own declared zone.
    for (let offset = 0; offset <= 2; offset++) {
      const day = new Date(Date.parse(local + "T00:00:00Z") + offset * 86_400_000);
      const date = day.toISOString().slice(0, 10), weekday = day.getUTCDay() || 7;
      for (const window of schedule.weekly_windows) {
        if (!window.days.includes(weekday)) continue;
        for (const time of [window.starts_at, window.ends_at]) {
          const key = `${zone}:${date}:${time}`;
          if (dutyWallTimes.has(key)) continue;
          dutyWallTimes.add(key);
          for (const instant of localInstantChoices(date, time, zone)) consider(instant);
        }
      }
    }
  }
  for (const message of messages) {
    consider(message.response_due_at);
    consider(message.expires_at);
  }
  return new Date(next).toISOString();
}
