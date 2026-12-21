import { noticeWorkspaceResult } from "../notices/workspace-notice-projection.js";
import { Injectable } from "@nestjs/common";
import { CampusDatesService } from "../campus-dates/campus-dates.service.js";
import { CampusEventsService, type CampusEventWorkspaceSource } from "../campus-events/campus-events.service.js";
import { NoticesService, type NoticeWorkspaceSource } from "../notices/notices.service.js";
import { SchoolService } from "../school/school.service.js";
import { GovernanceService } from "../governance/governance.service.js";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";
import { eventWorkHref, relationshipEventHref } from "./canonical-application-links.js";
import type { WorkspaceContributionContext, WorkspaceDomainContribution, WorkspaceRecord, WorkspaceWorkRecord } from "./workspace.contracts.js";
import type { CampusDateDto } from "../campus-dates/campus-dates.contracts.js";

function dateAfter(day: string, count: number): string {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

function timeLabel(value: Date | string, zone: string) {
  return new Intl.DateTimeFormat("en", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function dateLabel(day: string) {
  return new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));
}

function noticeHref(item: NoticeWorkspaceSource) {
  const href = `/areas/messages/updates/${encodeURIComponent(item.notice_id)}`;
  if (item.recipient_role === "person" && item.person_id) return `${href}?${new URLSearchParams({ scope: "self", person_id: item.person_id }).toString()}`;
  if (item.kind === "follow_up") return `${href}?focus=attention`;
  if ((item.recipient_role === "guardian" || item.recipient_role === "student") && item.student_id) {
    return `${href}?${new URLSearchParams({ scope: item.recipient_role === "guardian" ? "dependent" : "self", student_id: item.student_id }).toString()}`;
  }
  return href;
}

export function noticeWork(item: NoticeWorkspaceSource, context: WorkspaceContributionContext): WorkspaceWorkRecord | null {
  if (item.kind !== "response" && item.kind !== "follow_up") return null;
  const response = item.kind === "response";
  const dueAt = iso(item.due_at);
  // The owner rejects responses after their deadline; a manager's follow-up is
  // a different action with its own current authority and no invented SLA.
  const remaining = dueAt && response ? Date.parse(dueAt) - context.at.getTime() : Infinity;
  if (response && (!item.recipient_id || remaining < 0)) return null;
  const acknowledgement = item.response_mode === "acknowledgement";
  const urgency = !response || item.priority === "urgent" ? "critical" : remaining <= 2 * 60 * 60 * 1000 ? "due_soon" : "normal";
  const detail = response ? acknowledgement ? "Read and acknowledge the update." : "Choose your response."
    : [item.delivery_failures ? `${item.delivery_failures} delivery failed` : null,
      item.overdue_responses ? `${item.overdue_responses} responses overdue` : null].filter(Boolean).join(" · ");
  return {
    id: `notice:${response ? item.recipient_id : item.notice_id}:${response ? "response" : "follow-up"}`,
    kind: response ? "request" : "task", direction: "needs_me", state: "action_required", urgency,
    title: item.title, detail, ...(item.student_name ? { subject_label: item.student_name } : {}),
    status_label: response ? acknowledgement ? "Acknowledgement needed" : "Response needed" : "Follow-up needed",
    href: noticeHref(item), action_label: response ? acknowledgement ? "Acknowledge update" : "Respond to update" : "Review notice",
    source_label: "Announcements", source: { domain: "notices", kind: response ? "notice_recipient" : "notice",
      id: response ? item.recipient_id! : item.notice_id, action: response ? "respond" : "follow_up",
      revision: response ? item.recipient_revision : item.notice_revision },
    due_at: response ? dueAt : null, created_at: iso(item.published_at), occurs_at: null,
    ...(response && dueAt ? { due_label: `Due ${dateLabel(institutionLocalDate(context.timeZone,new Date(dueAt)))} · ${timeLabel(dueAt,context.timeZone)}` } : {}),
    tone: urgency === "critical" ? "critical" : urgency === "due_soon" || item.priority === "high" ? "attention" : "neutral",
  };
}

export function noticeContext(item: NoticeWorkspaceSource, context: WorkspaceContributionContext): WorkspaceRecord | null {
  if (item.kind !== "information" && item.kind !== "completed") return null;
  const completed = item.kind === "completed";
  const date = iso(completed ? item.responded_at : item.status === "cancelled" ? item.cancelled_at : item.published_at);
  return { id: `notice:${item.recipient_id}:${item.kind}`, title: item.title,
    ...(item.student_name ? { detail: item.student_name } : {}),
    status_label: completed ? item.response_mode === "acknowledgement" ? "Acknowledged" : "Response submitted"
      : item.status === "cancelled" ? "Update cancelled" : "New announcement",
    ...(date ? { time_label: timeLabel(date,context.timeZone), ...(completed ? { starts_at: date } : {}) } : {}),
    local_date: context.localDate, time_zone: context.timeZone,
    href: noticeHref(item), action_label: "Open update", source_label: "Announcements",
    tone: completed ? "success" : item.priority === "urgent" ? "attention" : "info" };
}

export function eventWorkspaceRecord(item: CampusEventWorkspaceSource, context: WorkspaceContributionContext): WorkspaceRecord {
  const startsAt = new Date(item.starts_at).toISOString(), endsAt = new Date(item.ends_at).toISOString();
  const current = Date.parse(startsAt) <= context.at.getTime();
  const invited = item.participation === "invited";
  const href = item.student_id && (item.viewer_role === "student" || item.viewer_role === "guardian")
    ? relationshipEventHref(item.viewer_role === "student" ? "self" : "dependent",item.student_id,item.event_id)
    : eventWorkHref(item.viewer_role === "admin" ? "manage" : "assigned",item.event_id);
  return { id: `event:${item.event_id}:${item.session_id ?? "event"}${item.student_id ? `:${item.student_id}` : ""}`,
    title: item.event_title,
    detail: [item.session_title && item.session_title !== item.event_title ? item.session_title : null,item.student_name,item.venue].filter(Boolean).join(" · "),
    status_label: invited ? "Invited" : current ? "Now" : "Scheduled",
    starts_at: startsAt, ends_at: endsAt, local_date: institutionLocalDate(context.timeZone,new Date(startsAt)), time_zone: item.time_zone,
    time_label: `${timeLabel(startsAt,item.time_zone)}–${timeLabel(endsAt,item.time_zone)}`,
    href, action_label: "Open event", source_label: "Campus events", tone: current && !invited ? "info" : "neutral" };
}

export function campusDateWorkspaceRecord(item: Pick<CampusDateDto,"id"|"title"|"category_label"|"starts_on">, context: WorkspaceContributionContext): WorkspaceRecord {
  const current = item.starts_on <= context.localDate;
  const day = current ? context.localDate : item.starts_on;
  return { id: `campus-date:${item.id}`, title: item.title, detail: item.category_label,
    status_label: current ? "Today" : "Upcoming", local_date: day, time_zone: context.timeZone,
    time_label: current ? "All day" : dateLabel(day), href: calendarHref(day,`milestones:${item.id}`,context),
    action_label: "Open calendar", source_label: "Campus dates", tone: current ? "info" : "neutral" };
}

function calendarHref(day: string, entry: string, context: WorkspaceContributionContext) {
  const calendar = new URLSearchParams({ date: day, entry });
  // Institution-wide dates have no learner ownership. Use a confirmed exact
  // relationship route only when one is needed to enter Calendar.
  const scope = context.snapshot;
  if (scope.relationships.length && !scope.membership_roles.includes("admin") && !scope.membership_roles.includes("staff")) {
    const relationship = scope.relationships[0]!;
    calendar.set("scope",relationship.relationship); calendar.set("student_id",relationship.student_id);
  }
  return `/areas/calendar?${calendar.toString()}`;
}

@Injectable()
export class CommunityWorkspaceContribution {
  constructor(private readonly notices: NoticesService, private readonly events: CampusEventsService,
    private readonly dates: CampusDatesService, private readonly school: SchoolService,
    private readonly governance: GovernanceService) {}

  async load(context: WorkspaceContributionContext): Promise<WorkspaceDomainContribution> {
    const { user,snapshot,localDate,timeZone,campusId } = context;
    if (snapshot.access_scope === "assigned_work") return { work: [],now: [],next: [] };
    const schoolId = snapshot.institution.id;
    const community=await context.communityProjection;
    const limitations: string[] = [];
    const read = async <T>(label: string, operation: () => Promise<T>, unavailable: T): Promise<T> => {
      try { return await operation(); }
      catch { limitations.push(`${label} could not be refreshed.`); return unavailable; }
    };
    const includeManagement = !!snapshot.acting_agent_id && snapshot.membership_roles.includes("admin") || snapshot.assignments.some(assignment => assignment.scope.kind === "institution"
      && assignment.scope.id === schoolId && assignment.action_key === "messages.send");
    const noticeSources = community?.noticeFacts ? noticeWorkspaceResult(community.noticeFacts,includeManagement) : await read("Announcements",
      () => this.notices.workspaceSources(user,schoolId,localDate,timeZone,includeManagement), { items: [], direct_updates: false });
    const coveredLegacyKinds = limitations.length === 0 ? ["notice_response", "notice_exception"] : [];
    const work = noticeSources.items.flatMap(item => { const record = noticeWork(item,context); return record ? [record] : []; });
    const now = noticeSources.items.filter(item => item.kind === "information").flatMap(item => {
      const record = noticeContext(item,context); return record ? [record] : [];
    });
    const completed = noticeSources.items.filter(item => item.kind === "completed").flatMap(item => {
      const record = noticeContext(item,context); return record ? [record] : [];
    });
    const next: WorkspaceRecord[] = [];
    const until = dateAfter(localDate,7);
    // Sequential owner calls retain the workspace's global bounded-read budget.
    const events = context.includeAgenda !== false && snapshot.membership_roles.some(role => role !== "member")
      ? await read("Campus events", () => this.events.workspaceTimeline(user,schoolId,localDate,until,timeZone,campusId), []) : [];
    for (const event of events) {
      const record = eventWorkspaceRecord(event,context);
      (Date.parse(record.starts_at!) <= context.at.getTime() && event.participation !== "invited" ? now : next).push(record);
    }
    const publishedDates = community?.dates ?? (context.includeAgenda === false ? [] : await read("Campus dates", () => this.dates.workspaceTimeline(user,schoolId,localDate,until), []));
    for (const date of publishedDates) {
      const record = campusDateWorkspaceRecord(date,context);
      (date.starts_on <= localDate ? now : next).push(record);
    }
    const calendarDays = community?.calendarDays ?? (context.includeAgenda === false ? [] : await read("Campus calendar", () => this.school.calendarDays(user,{ school_id:schoolId,from:localDate,to:until }), []));
    for (const day of calendarDays) {
      const record: WorkspaceRecord = { id: `calendar-day:${day.id}`, title: day.label || "Campus date",
        status_label: !day.is_instructional ? "No classes" : "Teaching day changed", local_date: day.date, time_zone: timeZone,
        time_label: day.date === localDate ? "All day" : dateLabel(day.date), href: calendarHref(day.date,`dates:${day.id}`,context),
        action_label: "Open calendar", source_label: "Campus calendar", tone: day.date === localDate ? "info" : "neutral" };
      (day.date === localDate ? now : next).push(record);
    }
    for (const policy of community?.acknowledgements ?? await read("Policy acknowledgements", () => this.governance.workspaceAcknowledgements(user,schoolId,localDate,timeZone), [])) {
      if (!policy.acknowledged_at) continue;
      completed.push({ id: `policy-acknowledged:${policy.id}`, title: policy.title, status_label: "Acknowledged",
        starts_at: new Date(policy.acknowledged_at).toISOString(), local_date: localDate, time_zone: timeZone,
        href: `/more/policies?${new URLSearchParams({policy:policy.id,policy_revision:String(policy.revision)}).toString()}`,
        action_label: "View policy", source_label: "Policies", tone: "success" });
    }
    const surfaces: Array<NonNullable<WorkspaceDomainContribution["surfaces"]>[number]> = [];
    if (noticeSources.direct_updates) surfaces.push({ area: "messages", capability: "notices.received",
      scopes: [{ kind: "self" }], surface: { key: "updates", label: "Updates", description: "Updates addressed to you and any required responses", href: "/areas/messages/updates" } });
    if (noticeSources.person_update_id) {
      const personId = noticeSources.person_update_id;
      surfaces.push({ area: "messages", capability: "notices.received",
        scopes: [{ kind: "self" }], surface: { key: `updates:person:${personId}`, label: "My updates",
          description: "Announcements for you and required responses", href: `/areas/messages/updates?${new URLSearchParams({ scope: "self", person_id: personId }).toString()}` } });
    }
    return { work,now,next,completed,coveredLegacyKinds, ...(limitations.length ? { limitations } : {}), ...(surfaces.length ? { surfaces } : {}) };
  }
}
