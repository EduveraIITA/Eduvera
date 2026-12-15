import { BadRequestException } from "@nestjs/common";
import { CAMPUS_DAILY_DEADLINE_MANAGE, CAMPUS_EVENT_OBSERVATION_MANAGE, CAMPUS_EVENT_WINDOW_MANAGE, CAMPUS_INSIGHTS_VIEW, CAMPUS_QR_MANAGE, CAMPUS_TERM_MANAGE } from "./campus-policy-access.js";
import { PERMISSIONS } from "./permissions.js";

export const ROLE_CONTEXTS = [
  { code: "institution", label: "Institution", permissions: ["calendar.manage", "gate.manage", "members.invite", "sis.manage", "fees.manage", "resources.manage", "facilities.manage", "accommodation.manage", "dining.manage", "attendance.view", "attendance.record", "attendance.review", "departure.manage", "messages.view", "messages.send", "groups.create", "ai.use", "learning.sessions.manage"] },
  { code: "class", label: "Class", permissions: ["attendance.view", "attendance.record", "photo.use", "timetable.view", "followups.manage", "messages.view", "messages.send", "groups.create", "reports.comment", "events.view", "events.manage", "ai.use", "learning.work.publish", "learning.assignments.manage", "learning.sessions.manage"] },
  { code: "campus", label: "Campus", permissions: ["schedule.scope.view", CAMPUS_TERM_MANAGE, CAMPUS_QR_MANAGE, CAMPUS_INSIGHTS_VIEW, CAMPUS_EVENT_WINDOW_MANAGE, CAMPUS_DAILY_DEADLINE_MANAGE, CAMPUS_EVENT_OBSERVATION_MANAGE] },
  { code: "building", label: "Building", permissions: ["schedule.scope.view"] },
  { code: "department", label: "Department", permissions: ["schedule.scope.view"] },
  { code: "event", label: "Event", permissions: ["events.view", "events.manage", "events.attendance"] },
  { code: "assessment", label: "Assessment", permissions: ["assessments.view", "assessments.mark", "assessments.moderate"] },
  { code: "trip", label: "Journey", permissions: ["departure.collect"] },
] as const;

const prerequisites: Record<string, string[]> = {
  "attendance.record": ["attendance.view"], "photo.use": ["attendance.view", "attendance.record"],
  "attendance.review": ["attendance.view"],
  "messages.send": ["messages.view"], "groups.create": ["messages.view", "messages.send"],
  "events.manage": ["events.view"], "events.attendance": ["events.view"],
  "assessments.mark": ["assessments.view"], "assessments.moderate": ["assessments.view"],
};

const operationalPresets = [
  {
    code: "hostel_warden", name: "Hostel warden", context_kind: "institution",
    description: "Manage accommodation setup and room arrangements. Individual stays and temporary items have their own responsibilities.",
    permissions: ["accommodation.manage"],
  },
  {
    code: "maintenance_lead", name: "Maintenance lead", context_kind: "institution",
    description: "Configure repair reporting and restore missing responsibility. Private repair work follows its named assignment.",
    permissions: ["facilities.manage"],
  },
  {
    code: "gate_security", name: "Gate security", context_kind: "institution",
    description: "Operate In & Out and record checked movements. Departure approvals stay with the school’s departure team.",
    permissions: ["gate.manage"],
  },
  {
    code: "mess_manager", name: "Mess manager", context_kind: "institution",
    description: "Set up dining services and restore missing responsibility. Each service keeps its named operators.",
    permissions: ["dining.manage"],
  },
] satisfies readonly {
  code: string; name: string; description: string; context_kind: typeof ROLE_CONTEXTS[number]["code"];
  permissions: readonly typeof PERMISSIONS[number]["code"][];
}[];

export function rolePermissions(context: string, requested: string[]) {
  const allowed: readonly string[] = ROLE_CONTEXTS.find((item) => item.code === context)?.permissions ?? [];
  if (!requested.length || requested.some((code) => !allowed.includes(code))) {
    throw new BadRequestException("Choose supported actions for this role's scope.");
  }
  if (requested.includes("assessments.mark") && requested.includes("assessments.moderate")) {
    throw new BadRequestException("Keep marking and independent review in separate roles.");
  }
  return [...new Set(requested.flatMap((code) => [code, ...(prerequisites[code] ?? [])]))].sort();
}

export function roleOptions() {
  return {
    contexts: ROLE_CONTEXTS,
    permissions: PERMISSIONS,
    prerequisites,
    operational_presets: operationalPresets.map(preset => ({
      ...preset, permissions: rolePermissions(preset.context_kind, [...preset.permissions]),
    })),
  };
}
