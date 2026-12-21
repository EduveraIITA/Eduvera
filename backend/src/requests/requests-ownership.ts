import type { RequestCategory } from "./requests.types.js";

const operationalCategoryPrefixes: Readonly<Record<RequestCategory, readonly string[]>> = {
  attendance: ["attendance.", "followups."],
  academics: ["timetable.", "day_plan.", "day-plans.", "assessments.", "reports."],
  events: ["events."],
  leave: ["leave.", "staff_leave.", "staff-leave."],
  staffing: ["staff.", "responsibilities.", "coverage."],
  transport: ["departure.", "transport."],
  finance: ["fees.", "finance."],
  governance: ["governance.", "policies."],
  communication: ["messages.", "notices."],
  care: ["care.", "safeguarding."],
};

export function institutionOperationalCategories(context: {school_id:string;assignments:readonly {
  action_key:string;capability_key:string;scope:{kind:string;id?:string}
}[]}): Set<RequestCategory> {
  const authority = context.assignments.filter((assignment) => assignment.scope.kind === "institution"
    && assignment.scope.id === context.school_id);
  return new Set((Object.keys(operationalCategoryPrefixes) as RequestCategory[]).filter((category) => {
    const prefixes = operationalCategoryPrefixes[category];
    return authority.some((assignment) => [assignment.action_key, assignment.capability_key]
      .some((key) => prefixes.some((prefix) => key === prefix.slice(0, -1) || key.startsWith(prefix))));
  }));
}
