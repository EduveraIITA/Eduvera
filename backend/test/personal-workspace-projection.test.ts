import { describe, expect, it } from "vitest";
import { applyWorkDeadline, nextKnownWorkspaceTransition, recentWorkspaceOutcomes, todayPriorityIds, workspaceAgenda, workspaceCivilDate, workspaceHorizon } from "../src/workspace/personal-workspace.projection.js";
import type { WorkspaceWorkRecord } from "../src/workspace/workspace.contracts.js";

const zone = "Asia/Kolkata", now = new Date("2026-12-18T20:00:00Z"), day = "2026-12-19";
function task(id: string, values: Partial<WorkspaceWorkRecord> = {}): WorkspaceWorkRecord {
  return { id, kind: "task", title: id, href: "/areas/timetable", action_label: "Open", urgency: "normal", ...values };
}

describe("connected daily briefing and full responsibility queue", () => {
  it("selects due, truly occurring and newly actionable work using the operating civil day", () => {
    const rows = [task("overdue", { due_at: "2026-12-18T18:00:00Z" }),
      task("urgent", { urgency: "critical", due_at: "2026-12-24T08:00:00Z" }),
      task("today", { due_at: "2026-12-19T06:00:00Z" }),
      task("new", { created_at: now.toISOString() }),
      task("occurring", { occurs_at: "2026-12-19T10:00:00Z", created_at: "2026-12-17T08:00:00Z" }),
      task("later", { due_at: "2026-12-24T08:00:00Z", created_at: now.toISOString(), occurs_at: now.toISOString() }),
      task("waiting", { direction: "waiting", urgency: "critical" }), task("old", { created_at: "2026-12-17T08:00:00Z" })];
    expect(todayPriorityIds(rows, day, zone)).toEqual(["overdue", "urgent", "today", "new", "occurring"]);
    expect(rows).toHaveLength(8);
    expect(workspaceCivilDate(now.toISOString(), zone)).toBe(day);
    expect(workspaceHorizon(day)).toBe("2026-12-26");
    expect(workspaceHorizon("2026-12-29")).toBe("2027-01-05");
  });
  it("escalates an actual deadline while retaining waiting and explicit critical status", () => {
    expect(applyWorkDeadline(task("due", { due_at: "2026-12-18T20:30:00Z" }), now).urgency).toBe("due_soon");
    expect(applyWorkDeadline(task("late", { due_at: "2026-12-18T19:00:00Z" }), now).urgency).toBe("overdue");
    expect(applyWorkDeadline(task("waiting", { direction: "waiting", due_at: "2026-12-18T19:00:00Z" }), now).urgency).toBe("normal");
    expect(applyWorkDeadline(task("critical", { urgency: "critical", due_at: "2026-12-18T19:00:00Z" }), now).urgency).toBe("critical");
  });
  it("retains all connected entries, sorts civil dates and preserves untimed facts and unique identities", () => {
    const rows = Array.from({ length: 9 }, (_, index) => ({ id: `class-${index}`, title: `Class ${index}`, starts_at: `2026-12-19T0${index}:00:00Z` }));
    const allDay = { id: "holiday", title: "Holiday", local_date: day };
    const warning = { id: "warning", title: "Time unconfirmed", tone: "attention" as const };
    const agenda = workspaceAgenda([...rows].reverse().concat([{ ...rows[0]! }]), zone);
    expect(agenda.map(row => row.id)).toEqual(rows.map(row => row.id));
    expect(workspaceAgenda([...rows, allDay, warning], zone).map(row => row.id).slice(0,3)).toEqual(["warning","holiday","class-0"]);
    expect(allDay).not.toHaveProperty("starts_at");
    expect(recentWorkspaceOutcomes([{...rows[0]!}, {...rows[1]!}, {...rows[0]!}]).map(row=>row.id)).toEqual(["class-1","class-0"]);
  });
});


describe("known Workspace temporal changes", () => {
  it("selects the next schedule or urgency transition without creating a new clock", () => {
    const at = new Date("2026-12-18T20:00:00Z");
    const agenda = [{ id: "class", title: "Class", starts_at: "2026-12-18T20:40:00Z", ends_at: "2026-12-18T21:40:00Z" }];
    const work = [task("due", { due_at: "2026-12-18T22:15:00Z" })];
    expect(nextKnownWorkspaceTransition(at, zone, agenda, work, [], [])).toBe("2026-12-18T20:15:00.000Z");
    expect(nextKnownWorkspaceTransition(at, zone, agenda, [], [], [])).toBe("2026-12-18T20:40:00.000Z");
    expect(nextKnownWorkspaceTransition(at, zone, [], [], [], [])).toBe("2026-12-19T18:30:00.000Z");
  });
  it("uses the next civil boundary across a shortened or lengthened local day", () => {
    expect(nextKnownWorkspaceTransition(new Date("2026-03-08T05:00:00Z"), "America/New_York", [], [], [], [])).toBe("2026-03-09T04:00:00.000Z");
    expect(nextKnownWorkspaceTransition(new Date("2026-11-01T04:00:00Z"), "America/New_York", [], [], [], [])).toBe("2026-11-02T05:00:00.000Z");
  });
});
