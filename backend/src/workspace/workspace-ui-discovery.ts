import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { WorkspaceUiCatalog, WorkspaceUiControl, WorkspaceUiFeature } from '../../../packages/contracts/src/workspace-ui.js';
import type { WorkspaceUiObservation } from '../../../packages/contracts/src/workspace-ui-control.js';
import type { WorkspaceArea, WorkspaceMoreGroup, WorkspaceSetupLink } from './workspace.contracts.js';
import { timetable, relationshipTimetable, teachingTimetable } from './workspace-ui-features/timetable.js';
import { attendance, attendanceRegisterSurface } from './workspace-ui-features/attendance.js';
import { facilities } from './workspace-ui-features/facilities.js';
import { campuses } from './workspace-ui-features/campuses.js';
import { notifications } from './workspace-ui-features/notifications.js';
import { relationshipDiary } from './workspace-ui-features/diary.js';
import { calendarBrowse } from './workspace-ui-features/calendar.js';
import { contributedEventBrowse, workspaceEventReadInput } from './workspace-ui-features/events.js';
import { contributedDiningBrowse, workspaceDiningReadInput } from './workspace-ui-features/dining.js';
import { contributedResourceBrowse, workspaceResourceReadInput } from './workspace-ui-features/resources.js';
import { contributedReportBrowse, workspaceReportReadInput } from './workspace-ui-features/reports.js';
import { assessmentFamilyBrowse, assessmentStaffBrowse } from './workspace-ui-features/assessments.js';
import { contributedAssignmentBrowse, workspaceAssignmentReadInput } from './workspace-ui-features/assignments.js';
import { staffAssignments, staffAssignmentsSurface, staffLeaveReview, staffLeaveReviewSurface } from './workspace-ui-features/staff.js';

export const WORKSPACE_UI_DINING_RESOURCES_HEADER = 'x-thatcampus-ui-dining-resources';
export const WORKSPACE_UI_DECLARED_ROUTES_HEADER = 'x-thatcampus-ui-declared-routes';
export const WORKSPACE_UI_ACADEMIC_STAFF_HEADER = 'x-thatcampus-ui-academic-staff';
export const WORKSPACE_UI_ASSIGNMENT_WORK_HEADER = 'x-thatcampus-ui-assignment-work';
export const WORKSPACE_UI_ASSIGNMENTS_HEADER = 'x-thatcampus-ui-assignments';

export type { WorkspaceUiCatalog, WorkspaceUiFeature } from '../../../packages/contracts/src/workspace-ui.js';

type WorkspaceUiSource = {
  readonly revision: string;
  readonly context: { readonly access_scope: string };
  readonly areas: readonly WorkspaceArea[];
  readonly more: { readonly groups: readonly WorkspaceMoreGroup[]; readonly setup?: readonly WorkspaceSetupLink[] };
};

const aliases: Readonly<Record<string, string>> = {
  'timetable.schedule': 'staff timetable class schedule agenda date',
  'attendance.registers': 'attendance registers roll call roster',
  'facilities.repairs': 'facilities repair repairs maintenance broken reporting',
  'messages.diary': 'diary homework practice learner study report complete reopen',
  'messages.assignments': 'assignment assignments coursework submitted publishing instructor learning class',
  'account.campuses': 'add new campus institution setup school workspace',
  'people.records': 'admission admissions enrolment enrollment learner student intake enroll enrol',
  'calendar.calendar': 'important dates deadlines milestones monthly calendar',
};

const pathOnly = /^\/(?:areas|more)(?:\/[a-z0-9-]+)+$/;
const menuKey = /^[a-z][a-z0-9-]*$/;
const managedSurfaces = new Map([timetable, attendance, facilities].map(feature => [feature.feature_id, feature]));
const manualDestinations = ['/areas/assistant', '/areas/care', '/more/account', '/more/connections', '/more/simulation',
  attendanceRegisterSurface, '/areas/attendance/coordination', '/areas/responsibilities', '/more/setup/responsibilities'];

/** Validate only workspace-issued destinations within the app route grammar. */
export function isWorkspaceUiManifestHref(href: string): boolean {
  if (href.length > 600 || /[\s#\\\p{Cc}]/u.test(href)) return false;
  const [path, query, extra] = href.split('?');
  if (!path || !pathOnly.test(path) || extra !== undefined) return false;
  if (query === undefined) return true;
  const params = new URLSearchParams(query);
  if (!query || params.toString() !== query || [...params].length > 8) return false;
  const keys = new Set<string>();
  for (const [key, value] of params) {
    if (keys.has(key) || !/^[a-z][a-z0-9_]{0,40}$/u.test(key) || !/^[A-Za-z0-9._:-]{1,160}$/u.test(value)) return false;
    keys.add(key);
  }
  return true;
}

function authorization(source: WorkspaceUiFeature['authorization']['source'], entry: Pick<WorkspaceSetupLink, 'capabilities' | 'scopes'>): WorkspaceUiFeature['authorization'] {
  return {
    source,
    capability_keys: [...new Set(entry.capabilities ?? [])].sort(),
    scope_kinds: [...new Set(entry.scopes?.map(scope => scope.kind))].sort(),
  };
}

function menuEntry(featureId: string, entry: WorkspaceSetupLink, source: WorkspaceUiFeature['authorization']['source']): WorkspaceUiFeature {
  const path = entry.href.split('?')[0]!;
  const handoff = manualDestinations.some(boundary => path === boundary || path.startsWith(`${boundary}/`)) ||
    new URLSearchParams(entry.href.split('?')[1]).has('attention_notification_id');
  return {
    feature_id: featureId,
    label: entry.label,
    description: entry.description ?? '',
    href: entry.href,
    navigation: handoff ? 'handoff' : 'manifest',
    context: [...new URLSearchParams(entry.href.split('?')[1]).keys()].map(key => ({ key, kind: 'bound', required: true })),
    actions: handoff ? [] : ['open'],
    controls: [],
    authorization: authorization(source, entry),
    owning_read: null,
  };
}

function contextualFeatureId(area: string, surface: WorkspaceSetupLink): string | undefined {
  const [base, context] = surface.key.split(':');
  if (!base || !menuKey.test(base)) return;
  const stem = `${area}.${base}`;
  return context === undefined ? stem : `${stem}.${createHash('sha256').update(surface.key).update('\0').update(surface.href).digest('hex').slice(0, 16)}`;
}

function contributedRelationshipTimetable(featureId: string, surface: WorkspaceSetupLink) {
  const match = /^schedule:(self|dependent):([a-f0-9-]+)$/iu.exec(surface.key);
  if (!match || !z.uuid().safeParse(match[2]).success || !surface.capabilities?.length) return;
  const variant = match[1] === 'self' ? 'self' : 'dependent';
  const params = new URLSearchParams({ scope: variant, student_id: match[2]! });
  if (surface.href !== `/areas/timetable/schedule?${params.toString()}` ||
      !surface.scopes?.some(scope => scope.kind === variant && scope.id === match[2])) return;
  return relationshipTimetable(featureId, surface.href, surface.label, variant);
}

function contributedRelationshipDiary(featureId: string, surface: WorkspaceSetupLink) {
  const match = /^diary:(self|dependent):([a-f0-9-]+)$/iu.exec(surface.key);
  if (!match || !z.uuid().safeParse(match[2]).success || !surface.capabilities?.length) return;
  const variant = match[1] === 'self' ? 'self' : 'dependent';
  const params = new URLSearchParams({ scope: variant, student_id: match[2]! });
  if (surface.href !== `/areas/messages/diary?${params.toString()}` ||
      !surface.scopes?.some(scope => scope.kind === variant && scope.id === match[2])) return;
  return relationshipDiary(featureId, surface.href, surface.label, variant);
}

function contributedCalendar(featureId: string, surface: WorkspaceSetupLink) {
  const variant = surface.key;
  if ((variant === 'assigned' || variant === 'manage' || variant === 'availability') &&
      surface.href === `/areas/calendar?surface=${variant}`) return calendarBrowse(featureId, surface.href, surface.label, variant);
  const match = /^calendar:(self|dependent):([a-f0-9-]+)$/iu.exec(variant);
  if (!match || !z.uuid().safeParse(match[2]).success) return;
  const scope = match[1] === 'self' ? 'self' : 'dependent';
  const params = new URLSearchParams({ scope, student_id: match[2]! });
  if (surface.href === `/areas/calendar?${params.toString()}` && surface.scopes?.some(value => value.kind === scope && value.id === match[2])) {
    return calendarBrowse(featureId, surface.href, surface.label, scope);
  }
}

function contributedAssessment(featureId: string, surface: WorkspaceSetupLink) {
  const variant = surface.key;
  if ((variant === 'manage' || variant === 'assigned') && surface.href === `/areas/assessments/${variant}` &&
      surface.capabilities?.some(key => ['assessments.view', 'assessments.mark', 'assessments.moderate'].includes(key)) &&
      surface.scopes?.some(scope => variant === 'manage' ? scope.kind === 'institution' : ['self', 'assessment', 'offering', 'class', 'institution'].includes(scope.kind))) {
    return assessmentStaffBrowse(featureId, surface.href, surface.label, variant);
  }
  const match = /^results:(self|dependent):([a-f0-9-]+)$/iu.exec(variant);
  if (!match || !z.uuid().safeParse(match[2]).success) return;
  const scope = match[1] === 'self' ? 'self' : 'dependent';
  const params = new URLSearchParams({ scope, student_id: match[2]! });
  if (surface.href === `/areas/assessments/results?${params.toString()}` &&
      surface.scopes?.some(value => value.kind === scope && value.id === match[2])) {
    return assessmentFamilyBrowse(featureId, surface.href, surface.label, scope);
  }
}

function contributedStaff(surface: WorkspaceSetupLink) {
  if (surface.key === 'mine' && surface.href === staffAssignmentsSurface &&
      surface.capabilities?.includes('staff.responsibilities.view') && surface.scopes?.some(scope => scope.kind === 'self')) return staffAssignments;
  if (surface.key === 'leave' && surface.href === staffLeaveReviewSurface &&
      surface.capabilities?.includes('staff.leave.review') && surface.scopes?.some(scope => scope.kind === 'institution')) return staffLeaveReview;
}

/** Contributed destinations can open by exact context. Only registered owners can expose acts. */
export function projectWorkspaceUiCatalog(manifest: WorkspaceUiSource, publicDemo: boolean, academicStaff = true, declaredRoutes = false, diningResources = false, assignmentsBrowse = false, assignmentWork = false): WorkspaceUiCatalog {
  const entries: WorkspaceUiFeature[] = [];
  const declaredOwners = new Map<string, typeof contributedEventBrowse>();
  if (declaredRoutes) {
    declaredOwners.set('events',contributedEventBrowse);
    declaredOwners.set('reports',contributedReportBrowse);
  }
  if (diningResources) {
    declaredOwners.set('dining',contributedDiningBrowse);
    declaredOwners.set('resources',contributedResourceBrowse);
  }
  if (manifest.context.access_scope === 'campus') {
    if (!publicDemo) entries.push({ ...notifications, authorization: authorization('current_account', {}) });
    const account = manifest.more.groups.flatMap(group => group.key === 'account'
      ? group.items.filter(item => item.key === 'account' && item.href === '/more/account')
      : []);
    if (account.length === 1 && account[0] && !publicDemo) {
      entries.push({ ...campuses, authorization: authorization('current_account', account[0]) });
    }
  }

  for (const area of manifest.areas) {
    if (!menuKey.test(area.key)) continue;
    if (isWorkspaceUiManifestHref(area.href) && !area.surfaces.some(surface => surface.href === area.href)) {
      entries.push(menuEntry(area.key, area, 'workspace_area'));
    }
    for (const surface of area.surfaces) {
      const featureId = contextualFeatureId(area.key, surface);
      if (!featureId || !isWorkspaceUiManifestHref(surface.href)) continue;
      if (featureId === 'people.records' && !surface.capabilities.includes('sis.manage')) continue;
      const scoped = area.key === 'timetable' ? contributedRelationshipTimetable(featureId, surface)
        : area.key === 'messages' ? contributedRelationshipDiary(featureId, surface) ?? (assignmentsBrowse ? contributedAssignmentBrowse(featureId, surface, assignmentWork) : undefined)
        : area.key === 'calendar' ? contributedCalendar(featureId, surface)
        : academicStaff && area.key === 'assessments' ? contributedAssessment(featureId, surface)
        : academicStaff && area.key === 'responsibilities' ? contributedStaff(surface)
        : declaredOwners.get(area.key)?.(featureId, surface);
      const managed = managedSurfaces.get(featureId) ?? scoped;
      const sourceHref = managed?.feature_id === attendance.feature_id ? attendanceRegisterSurface
        : scoped === staffAssignments ? staffAssignmentsSurface
        : scoped === staffLeaveReview ? staffLeaveReviewSurface
        : managed?.href;
      if (managed && (!scoped || !publicDemo) && manifest.context.access_scope === 'campus' && surface.href === sourceHref && surface.capabilities.length &&
          (surface.scopes.length || managed.definition.id === 'calendar-browse' && surface.capabilities.includes('campus_dates.published'))) {
        const authority = authorization('workspace_surface', surface);
        entries.push({ ...managed, authorization: authority });
        if (managed.feature_id === timetable.feature_id && surface.capabilities.includes('timetable.view')) {
          entries.push({ ...teachingTimetable, authorization: authority });
        }
      } else if (!managed || scoped) entries.push(menuEntry(featureId, surface, 'workspace_surface'));
    }
  }
  for (const group of manifest.more.groups) {
    for (const item of group.items) {
      if (menuKey.test(item.key) && isWorkspaceUiManifestHref(item.href)) entries.push(menuEntry(`more.${item.key}`, item, 'workspace_menu'));
    }
  }
  for (const item of manifest.more.setup ?? []) {
    if (menuKey.test(item.key) && isWorkspaceUiManifestHref(item.href)) entries.push(menuEntry(`setup.${item.key}`, item, 'workspace_menu'));
  }

  const count = new Map<string, number>();
  for (const feature of entries) count.set(feature.feature_id, (count.get(feature.feature_id) ?? 0) + 1);
  return { revision: manifest.revision, features: entries.filter(feature => count.get(feature.feature_id) === 1) };
}

/** Family threads can discover and open only their admitted learner's bound routes. */
export function workspaceUiFeatureMatchesAgentContext(feature: WorkspaceUiFeature, studentId: string | null): boolean {
  const selected = new URLSearchParams(feature.href.split('?')[1]).get('student_id');
  return selected === null || selected === studentId;
}

function words(value: string) {
  return [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
}

const searchFillers = new Set('a an and for from get go i in me my of open please prepare see show start take the to view want would you'.split(' '));

export function searchWorkspaceUiFeatures(catalog: WorkspaceUiCatalog, query: string): WorkspaceUiFeature[] {
  const input = words(query.slice(0, 160));
  const terms = input.filter(word => !searchFillers.has(word));
  return catalog.features.map(feature => {
    const names = new Set(words(`${feature.feature_id} ${feature.label}`));
    const stem = feature.feature_id.split('.').slice(0, 2).join('.');
    const description = new Set(words(`${feature.description} ${aliases[stem] ?? ''}`));
    const rank = terms.reduce((score, term) => score + (names.has(term) ? 4 : description.has(term) ? 2 : 0), 0);
    return { feature, rank };
  }).filter(({ rank }) => !input.length || rank > 0)
    .sort((left, right) => right.rank - left.rank || right.feature.actions.length - left.feature.actions.length
      || left.feature.feature_id.localeCompare(right.feature.feature_id))
    .slice(0, 12).map(({ feature }) => feature);
}

export function isAcademicStaffWorkspaceDefinition(id: string | undefined): boolean {
  return id === 'assessment-staff-browse' || id === 'assessment-family-browse' ||
    id === 'staff-assignments' || id === 'staff-leave-review';
}

const isoDate = z.iso.date();
const calendarDate = isoDate.refine(value => value >= '1900-01-01' && value <= '2200-12-31');
const timetableContext = z.object({ date: isoDate.optional() }).strict();
const emptyContext = z.object({}).strict();

/** Only declared context becomes route parameters. Route and scope always come from the catalogue. */
export function resolveWorkspaceUiFeature(catalog: WorkspaceUiCatalog, featureId: string, context?: unknown): WorkspaceUiFeature | undefined {
  const feature = catalog.features.find(entry => entry.feature_id === featureId);
  if (!feature) return undefined;
  const input = context === undefined ? {} : context;
  if (feature.navigation === 'managed' && feature.context.some(field => field.kind === 'date')) {
    const selection = timetableContext.safeParse(input);
    if (!selection.success) return undefined;
    const date = selection.data.date;
    if (date && feature.definition?.id === 'calendar-browse' && !calendarDate.safeParse(date).success) return;
    return date ? { ...feature, href: `${feature.href}${feature.href.includes('?') ? '&' : '?'}date=${encodeURIComponent(date)}` } : feature;
  }
  return emptyContext.safeParse(input).success ? feature : undefined;
}

function controlMatches(control: WorkspaceUiControl, controlId: string): boolean {
  if (!control.numbered_max) return control.control_id === controlId;
  const prefix = `${control.control_id}-`;
  const number = controlId.slice(prefix.length);
  return controlId.startsWith(prefix) && /^[1-9]\d?$/u.test(number) && Number(number) <= control.numbered_max;
}

export function workspaceUiControlSupported(feature: WorkspaceUiFeature, controlId: string, allowMonitored = false, allowReviews = false): boolean {
  return feature.actions.includes('act') && feature.controls.some(control => !!control.action && controlMatches(control, controlId)
    && (!control.definition || ['navigation', 'local_edit'].includes(control.definition.effect)
      || allowMonitored && control.definition.effect === 'monitored_effect' && !!control.definition.capability
      || allowReviews && control.definition.effect === 'review_request' && !!control.definition.capability));
}

export function workspaceUiFeatureOpenMatchesHref(feature: WorkspaceUiFeature, href: string): boolean {
  if (feature.navigation === 'handoff' || !isWorkspaceUiManifestHref(href)) return false;
  if (feature.navigation !== 'managed' || !feature.context.some(field => field.kind === 'date')) return feature.href === href;
  if (href === feature.href) return true;
  const prefix = `${feature.href}${feature.href.includes('?') ? '&' : '?'}date=`;
  const day = feature.definition?.id === 'calendar-browse' ? calendarDate : isoDate;
  return href.startsWith(prefix) && day.safeParse(href.slice(prefix.length)).success;
}

const declaredInstant = z.iso.datetime({ precision:3 }).refine(value =>
  value.endsWith('Z') && !value.startsWith('0000-') && new Date(value).toISOString() === value);
const declaredSelectorSchemas = {
  uuid:z.uuid(), page:z.string().regex(/^[1-9]\d{0,6}$/u), period:z.string().regex(/^[a-z0-9-]{1,32}$/iu), instant:declaredInstant,
};

function declaredOwnerMatchesHref(feature: WorkspaceUiFeature, href: string) {
  const spec = feature.owner_route;
  if (!spec || !isWorkspaceUiManifestHref(href)) return false;
  const [path, query] = href.split('?'), [basePath, baseQuery] = feature.href.split('?');
  if (path !== basePath) return false;
  const fixed = new URLSearchParams(baseQuery), params = new URLSearchParams(query);
  if (![...fixed].every(([key,value]) => params.get(key) === value) ||
      spec.exclusive?.some(([left,right]) => params.has(left) && params.has(right))) return false;
  return [...params].every(([key,value]) => {
    if (fixed.has(key)) return true;
    const selector = spec.selectors.find(candidate => candidate.key === key);
    return selector?.format === 'choice' ? selector.choices.includes(value)
      : !!selector && declaredSelectorSchemas[selector.format].safeParse(value).success;
  });
}

/** View-local selectors may change without changing the authorized source. */
export function workspaceUiFeatureMatchesHref(feature: WorkspaceUiFeature, href: string): boolean {
  if (feature.owner_route) return feature.navigation === 'managed' && declaredOwnerMatchesHref(feature, href);
  const definition = feature.definition?.id;
  const staffAssessment = definition === 'assessment-staff-browse', familyResults = definition === 'assessment-family-browse';
  if (feature.navigation !== 'managed' || !staffAssessment && !familyResults && feature.feature_id !== facilities.feature_id &&
      !feature.context.some(field => field.kind === 'date')) return feature.href === href;
  if ((staffAssessment || familyResults) && !isWorkspaceUiManifestHref(href)) return false;
  const [path, search, extra] = href.split('?');
  if (path !== feature.href.split('?')[0] || extra !== undefined || /[#\\\s]/u.test(href)) return false;
  const params = new URLSearchParams(search);
  const base = new URLSearchParams(feature.href.split('?')[1]);
  for (const [key, value] of base) {
    // An Assistant can inspect an ordinary queue the user already opened.
    // Only navigation dispatch requires the projection selector on entry.
    if (feature.feature_id === attendance.feature_id && key === 'projection_only' && !params.has(key)) continue;
    if (params.getAll(key).length !== 1 || params.get(key) !== value) return false;
  }
  const paging = z.string().regex(/^[1-9]\d{0,6}$/u);
  if (staffAssessment && params.has('assessment') !== params.has('projection_only') ||
      familyResults && params.has('assessment_id') !== params.has('publication_id')) return false;
  const allowed = staffAssessment ? {
    status: z.enum(['all', 'draft', 'scheduled', 'marking', 'submitted', 'moderated', 'published', 'cancelled']),
    assessment_page: paging, assessment: z.uuid(), projection_only: z.literal('1'),
  } : familyResults ? {
    result_year: z.string().regex(/^[a-z0-9-]{1,32}$/iu), result_kind: z.enum(['all', 'term', 'assessment']),
    result_page: paging, assessment_id: z.uuid(), publication_id: z.uuid(),
  } : definition === 'calendar-browse' ? {
    date: calendarDate, view: z.enum(['month', 'list', 'day']), calendar_page: paging,
    type: z.enum(['milestones', 'dates', 'events', 'assessments', 'services']),
  } : feature.definition?.id === 'timetable-relationship' ? {
    date: isoDate, view: z.enum(['day', 'week']),
  } : feature.definition?.id === 'timetable-teaching' ? {
    date: isoDate, view: z.enum(['day', 'month', 'year']),
  } : feature.definition?.id === 'diary-relationship' ? {
    date: isoDate, filter: z.enum(['all', 'attention', 'homework', 'updates']), page: paging, diary_item: z.uuid(),
  } : feature.feature_id === facilities.feature_id ? {
    view: z.enum(['mine', 'all']), state: z.enum(['open', 'closed', 'all']), page: paging,
    repair_id: z.uuid(), action: z.literal('report'),
  } : feature.feature_id === attendance.feature_id ? {
    date: isoDate, page: paging, search: z.string().min(1).max(120).regex(/^[^\p{Cc}]*$/u),
    attendance_view: z.string().regex(/^[a-z_]{1,40}$/u), activity_kind: z.string().regex(/^[a-z_]{1,60}$/u),
  } : {
    date: isoDate,
    occurrence_id: z.uuid(),
    calendar_page: paging,
    page: paging,
  };
  for (const [key, value] of params) {
    if (base.has(key)) continue;
    const schema = Object.hasOwn(allowed, key) ? allowed[key as keyof typeof allowed] : undefined;
    if (!schema || params.getAll(key).length !== 1 || !schema.safeParse(value).success) return false;
  }
  return !(params.has('page') && params.has('calendar_page') || params.has('repair_id') && params.has('action'));
}

/** Only exact observed selectors are passed to the owning read. */
export function workspaceUiObservationReadInput(feature: WorkspaceUiFeature, observation: WorkspaceUiObservation): Record<string, string | number> | undefined {
  if (feature.feature_id !== observation.feature || !feature.owning_read || !workspaceUiFeatureMatchesHref(feature, observation.href)) return;
  const params = new URLSearchParams(observation.href.split('?')[1]);
  const page = params.get('calendar_page') ?? params.get('page');
  if (feature.feature_id === facilities.feature_id) {
    const repair = params.get('repair_id');
    return repair ? { repair_id: repair } : {
      view: params.get('view') ?? 'mine', state: params.get('state') ?? 'open', ...(page ? { page: Number(page) } : {}),
    };
  }
  if (feature.definition?.id === 'dining-browse') return workspaceDiningReadInput(params,observation);
  if (feature.definition?.id === 'resource-browse') return workspaceResourceReadInput(params);
  if (feature.definition?.id === 'assignments-browse') return workspaceAssignmentReadInput(params);
  if (feature.definition?.id === 'event-browse') return workspaceEventReadInput(params);
  if (feature.definition?.id === 'report-staff-releases' || feature.definition?.id === 'report-family-progress') {
    return workspaceReportReadInput(params, feature.definition.id === 'report-family-progress');
  }
  if (feature.definition?.id === 'assessment-staff-browse') {
    const id = params.get('assessment');
    return id ? { id } : {};
  }
  if (feature.definition?.id === 'assessment-family-browse') {
    const id = params.get('assessment_id'), publication = params.get('publication_id');
    return id && publication ? { id, publication_id: publication } : {};
  }
  if (!feature.context.some(field => field.kind === 'date')) return {};
  const hrefDate = params.get('date');
  const observedDate = observation.controls.find(control => control.id === 'date' && control.kind === 'date')?.value;
  if (hrefDate && observedDate !== undefined && observedDate !== hrefDate) return;
  if (feature.definition?.id === 'diary-relationship' && params.has('diary_item')) {
    return { diary_item: params.get('diary_item')!, ...(hrefDate ? { date: hrefDate } : {}) };
  }
  const date = isoDate.safeParse(hrefDate ?? observedDate);
  if (!date.success) return;
  if (feature.definition?.id === 'diary-relationship') return { date: date.data };
  if (feature.definition?.id === 'calendar-browse') return calendarDate.safeParse(date.data).success ? { date: date.data } : undefined;
  const search = params.get('search'), view = params.get('attendance_view'), kind = params.get('activity_kind');
  return { date: date.data, ...(page ? { page: Number(page) } : {}), ...(search ? { search } : {}), ...(view ? { view } : {}), ...(kind ? { kind } : {}) };
}
