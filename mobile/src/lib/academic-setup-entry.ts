import type { EducationMode, InstitutionTerminology } from '../../../packages/contracts/src/onboarding';
import type { InstitutionPresentation } from '../../../packages/contracts/src/institution-first-setup';
import { terminologyPreview } from './institution-first-setup';
import type { NativePendingAction } from './native-pending-action';

const academics = '/more/setup/institution/academics';
const learning = '/areas/messages/assignments';
const people = '/areas/people/participants';
const origin = 'from_academic_start=1';
const catalogue = (kind: 'classes' | 'terms' | 'subjects', options = '') =>
  `${academics}?academic_catalog=${kind}&${origin}${options}`;

export const academicSetupStartHref = `${academics}?start=1`;
export function isAcademicSetupReturn(href: string) {
  const values = new URLSearchParams(href.split('?')[1] ?? '').getAll('from_academic_start');
  return values.length === 1 && values[0] === '1';
}

export function programmeIntakeEndpoint(schoolId: string) {
  return `/api/v1/schools/${encodeURIComponent(schoolId)}/people/participation-groups`;
}

function intakeCommand(action: NativePendingAction) {
  if (action.method !== 'POST' || action.endpoint !== programmeIntakeEndpoint(action.scope.schoolId)
    || action.payload.kind !== 'json' || new URLSearchParams(action.ownerHref.split('?')[1]).get('edit') !== 'create_intake') return null;
  const body = JSON.parse(action.payload.body);
  return body?.programme_intake && body.idempotency_key === action.clientId ? body : null;
}

function matchesIntake(value: unknown, body: { name: string; programme_intake: Record<string, unknown> }) {
  const row = value as { name?: string; programme_intake?: Record<string, unknown> } | null;
  return row?.name === body.name && ['programme_id', 'intake_label', 'starting_stage', 'campus_id', 'intake_period_id', 'intake_period_revision'].every(
    field => row.programme_intake?.[field] === body.programme_intake[field]) &&
    (body.programme_intake.intake_period_id === undefined ||
      (row.programme_intake?.intake_window as { id?:string } | undefined)?.id === body.programme_intake.intake_period_id);
}

const groupId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

export function programmeIntakeRefreshPath(value: unknown, action: NativePendingAction) {
  const body = intakeCommand(action);
  if (!body) return action.refreshPath;
  const receipt = value as { id?: string; school_id?: string; review_id?: string; revision?: number } | null;
  if (!receipt || !groupId(receipt.id) || receipt.school_id !== action.scope.schoolId || receipt.review_id !== action.clientId
    || receipt.revision !== 1 || !matchesIntake(receipt, body))
    throw new Error('The saved intake did not match your reviewed details.');
  return `${programmeIntakeEndpoint(action.scope.schoolId)}/${receipt.id}`;
}

export function acceptedProgrammeIntake(value: unknown, action: NativePendingAction) {
  const body = intakeCommand(action);
  if (!body) return null;
  const group = value as { id?: string; revision?: number } | null;
  if (!group || !groupId(group.id) || `${programmeIntakeEndpoint(action.scope.schoolId)}/${group.id}` !== action.refreshPath
    || !Number.isSafeInteger(group.revision) || group.revision! < 1 || !matchesIntake(group, body))
    throw new Error('The current intake could not be confirmed. Your original save is retained.');
  return group.id;
}

type Entry = { key: string; title: string; detail?: string; icon: string; href: string };
const modes: readonly { mode: EducationMode; entries: readonly Entry[] }[] = [
  { mode: 'school', entries: [
    { key: 'class', title: 'Add a class', detail: 'Set up a year group, section and optional homeroom.', icon: 'classes', href: catalogue('classes', '&academic_edit=new&cohort=class') },
  ] },
  { mode: 'tutoring', entries: [
    { key: 'rolling', title: 'Add a tutoring group', detail: 'Start a batch without an academic year.', icon: 'groups', href: `${learning}?group_setup=1&group_example=batch&${origin}` },
    { key: 'formal', title: 'Add a batch for an academic year', detail: 'Set up a named batch in the class timetable.', icon: 'classes', href: catalogue('classes', '&academic_edit=new&cohort=coaching_batch') },
  ] },
  { mode: 'higher_education', entries: [
    { key: 'programme', title: 'Add a programme', detail: 'Organise courses around a qualification or area of study.', icon: 'learning', href: `${learning}?view=programmes&programme=new&${origin}` },
    { key: 'intake', title: 'Add an intake', detail: 'Group learners by when they started their studies.', icon: 'groups', href: `${people}?view=groups&edit=create_intake&${origin}` },
    { key: 'course', title: 'Add a course offering', detail: 'Connect a teaching group to a subject and teaching period.', icon: 'learning', href: `${learning}?view=courses&group_setup=1&${origin}` },
  ] },
  { mode: 'vocational', entries: [
    { key: 'workshop', title: 'Add a workshop or training group', detail: 'Start with a named group and add its people later.', icon: 'learning', href: `${learning}?group_setup=1&group_example=workshop&${origin}` },
    { key: 'programme', title: 'Set up a qualification programme', detail: 'Add an optional award and owning department.', icon: 'learning', href: `${learning}?view=programmes&programme=new&${origin}` },
  ] },
  { mode: 'other', entries: [
    { key: 'group', title: 'Add a learning group', detail: 'Choose a name for the people you teach together.', icon: 'groups', href: `${learning}?group_setup=1&${origin}` },
  ] },
];

export type AcademicDisplayContext = {
  education_modes?: readonly EducationMode[] | undefined;
  operating_locale?: string | null | undefined;
  terminology?: InstitutionTerminology | undefined;
  starter_template?: InstitutionPresentation['starter_template'];
};

export const institutionPresentationPath = (schoolId: string) =>
  `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/preferences/`;

export const campusPresentationPath = (schoolId: string, campusId: string) =>
  `${institutionPresentationPath(schoolId)}campuses/${encodeURIComponent(campusId)}/`;

export function academicDisplayContext(response: InstitutionPresentation | undefined, schoolId: string, campusId?: string): AcademicDisplayContext | undefined {
  if (response?.schema_version !== 1 || response.school_id !== schoolId) return undefined;
  if (campusId && (response.campus_terminology?.campus_id !== campusId || response.campus_format?.campus_id !== campusId)) return undefined;
  return { education_modes: response.education_modes,
    operating_locale: campusId ? response.campus_format!.locale : response.locale,
    terminology: campusId ? { ...response.terminology, ...response.campus_terminology!.overrides } : response.terminology,
    ...(response.starter_template ? { starter_template: response.starter_template } : {}) };
}

export function academicSetupTerms(context?: AcademicDisplayContext) {
  if (!context || (!context.starter_template && !context.education_modes?.length && !Object.keys(context.terminology ?? {}).length)) return undefined;
  return {
    ...(context.starter_template?.terminology ?? terminologyPreview(context.education_modes ?? [], context.operating_locale ?? null)),
    ...context.terminology,
  };
}

export function academicSetupRecords(terms?: InstitutionTerminology) {
  return [
    { key: 'roster', title: 'Import a roster', detail: 'Review a spreadsheet of people before adding them.', icon: 'import', href: `${people}?edit=add&${origin}` },
    { key: 'classes', title: 'Classes and batches', icon: 'classes', href: catalogue('classes') },
    { key: 'subjects', title: terms?.subject ? `${terms.subject} catalogue` : 'Subjects', icon: 'learning', href: catalogue('subjects') },
    { key: 'periods', title: terms?.academic_period ? `${terms.academic_period} settings` : 'Teaching periods', icon: 'calendar', href: catalogue('terms') },
    { key: 'courses', title: 'Courses and learning groups', icon: 'learning', href: `${learning}?view=courses&${origin}` },
  ] satisfies readonly Entry[];
}

export function academicSetupEntries(selectedModes: readonly EducationMode[], supportsCoaching: boolean, terms?: InstitutionTerminology) {
  const seen = new Set<string>();
  const ordered = [...modes.filter(item => selectedModes.includes(item.mode)), ...modes.filter(item => !selectedModes.includes(item.mode))];
  const entries = ordered.flatMap(item => item.entries.filter(entry => {
    if (seen.has(entry.key) || entry.key === 'formal' && !supportsCoaching) return false;
    seen.add(entry.key);
    return true;
  }).map(entry => ({
    ...entry,
    title: entry.key === 'programme' && terms?.programme ? `Add ${terms.programme}`
      : entry.key === 'group' && terms?.learning_group ? `Add ${terms.learning_group}` : entry.title,
    ...(entry.key === 'course' && terms?.subject && terms.academic_period ? {
      detail: `Set up delivery and enrolment · ${terms.subject} · ${terms.academic_period}`,
    } : {}),
    recommended: selectedModes.includes(item.mode),
  })));
  const recommended = entries.filter(entry => entry.recommended);
  return { recommended: recommended.length ? recommended : entries, other: recommended.length ? entries.filter(entry => !entry.recommended) : [] };
}
