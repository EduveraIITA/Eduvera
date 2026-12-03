import { assignmentWorkflowSkill } from './assignment-work.js';
import type { ToolDefinition } from './providers.js';

export type WorkflowSkill = {
  id: string;
  revision: number;
  steps: readonly { requires: readonly [string, ...string[]]; guidance: string }[];
};

/** Reviewed workflow guidance. Every referenced operation must be offered in this model call. */
export const AGENT_SKILLS: readonly WorkflowSkill[] = [
  {
    id: 'schedule-and-register', revision: 2,
    steps: [
      {
        requires: ['scheduled_activities'],
        guidance: 'Use the campus-local date. Interpret a day number in the month and year already under discussion. Use the source link when the user wants to inspect the schedule.',
      },
      {
        requires: ['show_activity_attendees'],
        guidance: 'For a request to see attendees, use show_activity_attendees with the date. Use recorded statuses. Resolve a unique class from authorized results and check further pages if needed. Ask which class only if multiple plausible matches remain.',
      },
      {
        requires: ['scheduled_activities', 'activity_attendees'],
        guidance: 'For further roster analysis, list the scheduled activities, then read attendee marks for the exact occurrence.',
      },
      {
        requires: ['scheduled_activities', 'class_registers', 'attendance_register'],
        guidance: 'If the activity agenda is empty for a class attendance request, check authorized academic class registers.',
      },
      {
        requires: ['my_timetable'],
        guidance: 'Treat a personal teaching or learner timetable as scoped to that person. For school-wide planning, use authorized shared schedule sources when available.',
      },
    ],
  },
  {
    id: 'attendance-observations-v1', revision: 2,
    steps: [
      {
        requires: ['record_student_attendance'],
        guidance: 'Use single-student attendance for one learner. Resolve the person and date from current authorized sources and conversation context. Take observations from the user.',
      },
      {
        requires: ['record_attendance'],
        guidance: 'Use class attendance for a requested whole register. Take observations from the user and leave omitted statuses unknown.',
      },
    ],
  },
  {
    id: 'principal-analysis-v1', revision: 2,
    steps: [
      {
        requires: ['principal_analytics'],
        guidance: 'Read requested learner, class or institution scopes separately over the same period. Use server-calculated aggregates and denominators and label projections or incomplete data. Present indicators as prompts for human review.',
      },
    ],
  },
  assignmentWorkflowSkill,
];

const MAX_OFFERED_SKILLS = 3;

export function withAgentSkills(tools: readonly ToolDefinition[], focus: readonly string[] = []): ToolDefinition[] {
  const names = new Set(tools.map(tool => tool.name));
  const applicable = AGENT_SKILLS.flatMap(skill => {
    const steps = skill.steps.filter(step => step.requires.every(name => names.has(name)));
    const matches = new Set(steps.flatMap(step => step.requires));
    const anchor = tools.findIndex(tool => matches.has(tool.name));
    if (anchor < 0) return [];
    const focused = focus.findIndex(name => matches.has(name));
    return [{ skill, steps, anchor, priority: focused < 0 ? focus.length + anchor : focused }];
  });
  const guidance = new Map<number, string[]>();
  for (const { skill, steps, anchor } of applicable.sort((left, right) => left.priority - right.priority).slice(0, MAX_OFFERED_SKILLS)) {
    const instruction = `[Skill ${skill.id}@${skill.revision}] ${steps.map(step => step.guidance).join(' ')}`;
    guidance.set(anchor, [...(guidance.get(anchor) ?? []), instruction]);
  }
  return tools.map((tool, index) => {
    const instructions = guidance.get(index);
    return instructions ? { ...tool, description: `${tool.description}\n${instructions.join('\n')}` } : tool;
  });
}
