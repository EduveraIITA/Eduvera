import type { AssistantNavigationDestination, AssistantNavigationResult, AssistantWorkspaceContext } from './assistant-navigation-contract.js';
export type { AssistantNavigationDestination, AssistantNavigationResult, AssistantWorkspaceContext } from './assistant-navigation-contract.js';

export const ASSISTANT_NAVIGATION_VERSION = '1';
export const ASSISTANT_NAVIGATION_HEADER = 'x-thatcampus-assistant-navigation';

// Public view labels only. Record IDs, user-defined labels and workspace
// contents are never accepted as screen context.
const screenTitles = {
  '/today': 'Today',
  '/work': 'Work',
  '/work/staff-leave': 'Staff leave',
  '/work/fee-reviews': 'Fee reviews',
  '/work/in-out/approvals': 'Gate approvals',
  '/areas': 'Areas',
  '/areas/calendar': 'Calendar',
  '/areas/timetable': 'Timetable',
  '/areas/timetable/schedule': 'Schedule',
  '/areas/timetable/planning': 'Timetable planning',
  '/areas/timetable/session': 'Teaching session',
  '/areas/attendance': 'Attendance',
  '/areas/attendance/registers': 'Attendance registers',
  '/areas/attendance/coordination': 'Attendance coordination',
  '/areas/attendance/records': 'Attendance records',
  '/areas/attendance/thresholds': 'Attendance thresholds',
  '/areas/attendance/follow-ups': 'Attendance follow-ups',
  '/areas/attendance/evidence': 'Attendance evidence',
  '/areas/attendance/leave': 'Attendance leave',
  '/areas/attendance/leave/review': 'Review attendance leave',
  '/areas/people': 'People',
  '/areas/people/participants': 'People directory',
  '/areas/people/groups': 'People groups',
  '/areas/people/records': 'Student records',
  '/areas/people/classes': 'Classes',
  '/areas/people/import': 'People import',
  '/areas/messages': 'Messages',
  '/areas/messages/conversations': 'Conversations',
  '/areas/messages/updates': 'Updates',
  '/areas/messages/assignments': 'Assignments',
  '/areas/messages/diary': 'Diary',
  '/areas/learning': 'Learning',
  '/areas/learning/offerings': 'Course offerings',
  '/areas/learning/elective-changes': 'Elective changes',
  '/areas/care': 'Care',
  '/areas/care/concerns': 'Care concerns',
  '/areas/resources': 'Resources',
  '/areas/facilities': 'Facilities',
  '/areas/dining': 'Dining',
  '/areas/accommodation': 'Accommodation',
  '/areas/responsibilities': 'Responsibilities',
  '/areas/responsibilities/coverage': 'Coverage',
  '/areas/responsibilities/leave': 'Staff leave',
  '/areas/responsibilities/mine': 'My responsibilities',
  '/areas/in-out': 'Gate and visits',
  '/areas/in-out/visits': 'Visits',
  '/areas/in-out/operate': 'Record movements',
  '/areas/in-out/manage': 'Manage entry points',
  '/areas/fees': 'Fees',
  '/areas/fees/account': 'Fee account',
  '/areas/fees/ledger': 'Fee ledger',
  '/areas/reports': 'Reports',
  '/areas/reports/progress': 'Progress reports',
  '/areas/reports/remarks': 'Report remarks',
  '/areas/assessments': 'Assessments',
  '/areas/assessments/assigned': 'Assigned assessments',
  '/areas/assessments/manage': 'Manage assessments',
  '/areas/assessments/results': 'Assessment results',
  '/areas/results': 'Results',
  '/areas/insights': 'Insights',
  '/areas/insights/review': 'Insights review',
  '/areas/insights/learning-review': 'Learning review',
  '/areas/insights/followups': 'Insights follow-ups',
  '/areas/insights/operations': 'Operations insights',
  '/areas/insights/finance': 'Finance insights',
  '/areas/departure': 'Departure',
  '/areas/departure/plan': 'Departure plan',
  '/areas/departure/manage': 'Manage departure',
  '/areas/departure/operate': 'Operate departure',
  '/areas/events': 'Events',
  '/areas/events/assigned': 'Assigned events',
  '/areas/events/manage': 'Manage events',
  '/areas/events/calendar': 'Event calendar',
  '/areas/campus-view': 'Campus view',
  '/more': 'More',
  '/more/account': 'Account',
  '/more/account/details': 'Personal details',
  '/more/account/appearance': 'Appearance',
  '/more/account/assistant': 'Assistant preferences',
  '/more/account/campuses': 'My campuses',
  '/more/account/security': 'Account security',
  '/more/connections': 'Connected apps',
  '/more/policies': 'Policies',
  '/more/feedback': 'Teaching feedback',
  '/more/verification': 'Organization verification',
  '/more/governance': 'Governance',
  '/more/notifications': 'Notifications',
  '/more/setup': 'Campus setup',
  '/more/setup/capabilities': 'Setup capabilities',
  '/more/setup/people': 'People setup',
  '/more/setup/people/access': 'People access',
  '/more/setup/people/invitations': 'Invitations',
  '/more/setup/responsibilities': 'Staff responsibilities',
  '/more/setup/whole-campus': 'Whole campus setup',
  '/more/setup/organization': 'Organization setup',
  '/more/setup/institution': 'Institution setup',
  '/more/setup/institution/academics': 'Academic setup',
  '/more/setup/institution/campus': 'Campus spaces',
  '/more/setup/institution/history': 'Institution history',
  '/more/setup/institution/promotion': 'Academic promotion',
  '/more/setup/institution/operating-rules': 'Operating rules',
  '/more/virtual-campus': 'Virtual Campus',
  '/more/simulation': 'Simulation',
  '/account/security': 'Account security',
} as const;

// These variants select an existing view. A record name, field value or query
// from the workspace is never used as a prompt label.
const screenVariants: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '/today': { 'view:upcoming': 'Upcoming', 'view:history': 'Today history' },
  '/work': { 'tab:requests': 'Requests', 'tab:tasks': 'Tasks', 'tab:offers': 'Offers',
    'section:requests': 'Requests', 'section:tasks': 'Tasks', 'section:offers': 'Offers' },
  '/areas/attendance/records': { 'view:eligibility': 'Attendance eligibility', 'view:copilot': 'Attendance analysis' },
  '/areas/care/concerns': { 'section:message_reports': 'Message reports' },
  '/areas/people/records': { 'record:student': 'Student record' },
  '/areas/messages/assignments': { 'scope:class': 'Class assignments', 'scope:offering': 'Course assignments',
    'scope:person': 'Learner assignments' },
  '/areas/timetable/schedule': { 'view:month': 'Monthly timetable', 'view:year': 'Annual timetable' },
  '/areas/calendar': { 'surface:availability': 'Service changes calendar',
    'surface:assigned': 'Campus dates', 'surface:manage': 'Manage campus dates' },
  '/areas/resources': { 'view:mine': 'My resources' },
  '/areas/insights': { 'scope:institution': 'Institution insights', 'scope:assigned': 'My work insights' },
  '/more/setup/responsibilities': { 'context:work': 'Staff responsibility detail' },
};

const screenPaths = Object.keys(screenTitles).sort((left, right) => right.length - left.length);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const destinationKey = /^nav_[a-f0-9]{20}$/u;
const safePath = /^\/(?:today|work|areas|more|account\/security)(?:\/[a-zA-Z0-9_-]+)*$/u;

export function assistantScreenTitle(screenKey: string): string | undefined {
  const [path, variant, extra] = screenKey.split('|');
  if (!path || extra !== undefined || !Object.hasOwn(screenTitles, path)) return;
  if (variant !== undefined) {
    const variants = screenVariants[path];
    return variants && Object.hasOwn(variants, variant) ? variants[variant] : undefined;
  }
  return screenTitles[path as keyof typeof screenTitles];
}

export function assistantScreenKeyForHref(href: string): string | undefined {
  const pathname = href.split(/[?#]/u, 1)[0];
  if (!pathname || !safePath.test(pathname) || pathname.startsWith('/areas/assistant')) return;
  const path = screenPaths.find(item => pathname === item || pathname.startsWith(`${item}/`));
  if (!path) return;
  const query = new URLSearchParams(href.split('?')[1]?.split('#')[0]);
  for (const [name, value] of query) {
    const variant = name === 'student' && uuid.test(value) ? 'record:student' : `${name}:${value}`;
    const key = `${path}|${variant}`;
    if (assistantScreenTitle(key)) return key;
  }
  return path;
}

/** Shape check only. The owning manifest or current evidence must authorize
 * the exact destination and its selectors before the server returns it. */
export function assistantNavigationHref(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 650 || /[ #\\\p{Cc}]/u.test(value)) return;
  const pathname = value.split('?', 1)[0];
  if (!pathname || !safePath.test(pathname) || pathname.startsWith('/areas/assistant')) return;
  for (const [name, input] of new URLSearchParams(value.split('?')[1])) {
    if (!/^[a-z][a-z0-9_]{0,35}$/u.test(name) || input.length > 96 || /\p{Cc}/u.test(input)) return;
  }
  return value;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function parseAssistantWorkspaceContext(value: unknown): AssistantWorkspaceContext | undefined {
  const context = object(value);
  if (!context || context.version !== ASSISTANT_NAVIGATION_VERSION ||
      Object.keys(context).some(key => key !== 'version' && key !== 'screen_key')) return;
  if (context.screen_key === undefined) return { version: ASSISTANT_NAVIGATION_VERSION };
  if (typeof context.screen_key !== 'string' || context.screen_key.length > 100 ||
      !assistantScreenTitle(context.screen_key)) return;
  return { version: ASSISTANT_NAVIGATION_VERSION, screen_key: context.screen_key };
}

export function parseAssistantNavigation(value: unknown): AssistantNavigationResult | undefined {
  const result = object(value);
  if (!result || result.version !== ASSISTANT_NAVIGATION_VERSION ||
      typeof result.run_id !== 'string' || !uuid.test(result.run_id) ||
      typeof result.thread_id !== 'string' || !uuid.test(result.thread_id) ||
      typeof result.client_id !== 'string' || !uuid.test(result.client_id) ||
      (result.mode !== 'open' && result.mode !== 'choices') || !Array.isArray(result.destinations) ||
      result.destinations.length < 1 || result.destinations.length > 5 ||
      (result.mode === 'open' && result.destinations.length !== 1) ||
      Object.keys(result).some(key => !['version', 'run_id', 'thread_id', 'client_id', 'mode', 'destinations'].includes(key))) return;
  const destinations: AssistantNavigationDestination[] = [];
  for (const item of result.destinations) {
    const destination = object(item);
    const href = assistantNavigationHref(destination?.href);
    if (!destination || Object.keys(destination).some(key => !['key', 'label', 'href'].includes(key)) ||
        typeof destination.key !== 'string' || !destinationKey.test(destination.key) ||
        typeof destination.label !== 'string' || !destination.label.trim() || destination.label.length > 160 ||
        /\p{Cc}/u.test(destination.label) || !href ||
        destinations.some(existing => existing.key === destination.key || existing.href === href)) return;
    destinations.push({ key: destination.key, label: destination.label, href });
  }
  return { version: ASSISTANT_NAVIGATION_VERSION, thread_id: result.thread_id, run_id: result.run_id,
    client_id: result.client_id, mode: result.mode, destinations };
}
