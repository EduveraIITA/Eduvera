import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';
import type { WorkspaceSetupLink } from '../workspace.contracts.js';

const assignmentKinds = z.enum(['class', 'offering', 'self', 'dependent', 'person']);
const contextKey = { class: 'class_section_id', offering: 'offering_id', self: 'student_id', dependent: 'student_id', person: 'person_id' } as const;
const assignmentPath = '/areas/messages/assignments';
const pageNumber = z.number().int().min(1).max(10_000);
const instructorScope = (context: z.infer<typeof assignmentKinds>) => context === 'class' || context === 'offering';

export const workspaceAssignmentReadSchema = z.strictObject({
  context: assignmentKinds, context_id: z.uuid(), page: pageNumber, id: z.uuid().optional(),
}).refine(input => !input.id || instructorScope(input.context) || input.page === 1);

const press = (control_id: string, label: string, numbered_max?: number): WorkspaceUiControl => ({
  control_id, label, kind: numbered_max ? 'row' : 'button', action: 'press',
  ...(numbered_max ? { numbered_max } : {}),
  definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const observe = (control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl => ({
  control_id, label, kind, action: null,
  definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});

/** Extend the exact class, teaching appointment or current learner entry contributed by Learning. */
export function contributedAssignmentBrowse(featureId: string, surface: WorkspaceSetupLink, assignmentWork = false): WorkspaceUiFeatureDefinition | undefined {
  const [prefix, kind, rawId, extra] = surface.key.split(':');
  const variant = assignmentKinds.safeParse(kind), identity = z.uuid().safeParse(rawId);
  if (prefix !== 'assignments' || extra !== undefined || !variant.success || !identity.success) return;
  const key = contextKey[variant.data];
  const href = `${assignmentPath}?${new URLSearchParams({ scope: variant.data, [key]: identity.data }).toString()}`;
  const capabilities = variant.data === 'class' ? ['learning.assignments.manage'] : variant.data === 'offering'
    ? ['learning.assignments.manage', 'learning.assignments.review'] : variant.data === 'person' ? ['learning.assignments.view'] : ['messages.view'];
  if (surface.href !== href || !surface.capabilities?.some(capability => capabilities.includes(capability)) ||
      !surface.scopes?.some(scope => scope.kind === variant.data && scope.id === identity.data)) return;

  const learnerWork = assignmentWork && (variant.data === 'self' || variant.data === 'person');
  return {
    feature_id: featureId, href, label: surface.label,
    description: learnerWork
      ? 'Browse published assignments, prepare and save a private learner response, or request human review of the exact saved submission. Attachment changes and reviewer actions remain manual.'
      : 'Browse published assignments and open available details in this authorized context. Drafts, submission, review, and files stay under manual control.',
    definition: { id: 'assignments-browse', revision: 1, variant: variant.data, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: { version: 1, selectors: [{ key: 'page', format: 'page' }, { key: 'assignment', format: 'uuid' }] },
    navigation: 'managed', context: [{ key: 'scope', kind: 'bound', required: true }, { key, kind: 'bound', required: true }],
    actions: ['open', 'inspect', 'act'],
    controls: [
      observe('assignment-list', 'Published assignments', 'table'), press('assignment-row', 'Published assignment on this page', 10),
      observe('assignment-detail', 'Published assignment detail', 'dialog'),
      press('assignment-previous-page', 'Previous page'), press('assignment-next-page', 'Next page'),
      press('assignment-back', 'Back to assignments'),
      ...(learnerWork ? [
        { control_id: 'assignment-response', label: 'Your response', kind: 'text' as const, action: 'set' as const,
          definition: { effect: 'local_edit' as const, input: 'workspace-ui.bounded-text.v1' as const, exposure: 'local_only' as const } },
        { control_id: 'save-assignment-draft', label: 'Save draft', kind: 'button' as const, action: 'press' as const,
          definition: { effect: 'monitored_effect' as const, input: 'workspace-ui.no-input.v1' as const, exposure: 'safe_summary' as const, capability: 'save_assignment_draft' } },
        { control_id: 'review-submit-assignment', label: 'Review & submit attempt', kind: 'button' as const, action: 'press' as const,
          definition: { effect: 'review_request' as const, input: 'workspace-ui.no-input.v1' as const, exposure: 'safe_summary' as const, capability: 'submit_assignment' } },
      ] : []),
    ],
    owning_read: { capability: 'workspace_learning_assignments', scope: 'assigned' },
  };
}

/** Derive owning-read inputs from validated, bound routes only. */
export function workspaceAssignmentReadInput(params: URLSearchParams): Record<string, string | number> | undefined {
  const variant = assignmentKinds.safeParse(params.get('scope'));
  if (!variant.success) return;
  const key = contextKey[variant.data];
  const allowed = new Set(['scope', key, 'assignment', 'page']);
  if ([...params.keys()].some(name => !allowed.has(name) || params.getAll(name).length !== 1)) return;
  const rawPage = params.get('page') ?? '1';
  if (!/^[1-9]\d{0,4}$/u.test(rawPage)) return;
  const id = params.get('assignment');
  const parsed = workspaceAssignmentReadSchema.safeParse({ context: variant.data, context_id: params.get(key), page: Number(rawPage), ...(id !== null ? { id } : {}) });
  if (!parsed.success) return;
  const { context, context_id, page, id: detailId } = parsed.data;
  return { context, context_id, page, ...(detailId ? { id: detailId } : {}) };
}

const itemShape = z.object({
  id: z.uuid(), school_id: z.uuid(), state: z.enum(['draft', 'published']), revision: z.number().int().positive(),
  context_kind: z.enum(['class_term', 'learning_offering']).optional(), class_section_id: z.uuid().nullable(), offering_id: z.uuid().nullish(),
  title: z.string().optional(), due_at: z.unknown().optional(),
});
const dueInstant = z.iso.datetime({ offset: true });
function publishedHeader(item: z.infer<typeof itemShape>) {
  const title = item.title?.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 180);
  const due = dueInstant.safeParse(item.due_at);
  return { id: item.id, ...(title ? { title } : {}), ...(due.success ? { due_at: due.data } : item.due_at === null ? { due_at: null } : {}) };
}
const identityShape = z.object({ id: z.uuid() });
const learnerIdentityShape = identityShape.extend({ person_id: z.uuid() });
const listShape = z.object({
  context: z.enum(['class', 'offering', 'learner']), class_section: identityShape.optional(), offering: identityShape.optional(),
  student: identityShape.nullish(), learner: learnerIdentityShape.optional(), can_create: z.boolean(),
  items: z.array(itemShape).max(10), page: pageNumber, has_more: z.boolean(),
});
const staffDetailShape = z.object({
  context: z.enum(['class', 'offering']), item: itemShape,
  progress: z.object({ total: z.number().int().nonnegative(), submitted: z.number().int().nonnegative(), needs_review: z.number().int().nonnegative(),
    page: pageNumber, has_more: z.boolean() }),
});
const learnerDetailShape = z.object({
  context: z.literal('learner'), item: itemShape, student: identityShape.nullable(), learner: learnerIdentityShape,
  can_write: z.boolean(), can_review: z.boolean(),
});

/** Keep source evidence scoped and omit instructions, roster names, drafts, files and attempts. */
export function projectWorkspaceAssignmentBasis(raw: unknown, input: unknown, schoolId: string, studentId: string | null | undefined) {
  const request = workspaceAssignmentReadSchema.safeParse(input);
  const changed = () => new ConflictException('The visible assignment could not be rechecked under your current access.');
  if (!request.success) throw changed();
  const { context, context_id, id, page } = request.data;
  const instructor = instructorScope(context), relationship = context === 'self' || context === 'dependent';
  if (relationship && studentId !== context_id || instructor && studentId) throw changed();
  const itemMatches = (item: z.infer<typeof itemShape>) => item.school_id === schoolId && (context === 'offering' || context === 'person'
    ? item.context_kind === 'learning_offering' && (context === 'offering' ? item.offering_id === context_id : !!item.offering_id) && item.class_section_id === null
    : (!item.context_kind || item.context_kind === 'class_term') && !item.offering_id &&
      (context === 'class' ? item.class_section_id === context_id : item.class_section_id !== null));
  if (!id) {
    const list = listShape.safeParse(raw);
    if (!list.success || list.data.page !== page || list.data.context !== (instructor ? context : 'learner')) throw changed();
    const owner = context === 'class' ? list.data.class_section : context === 'offering' ? list.data.offering : context === 'person' ? list.data.learner : list.data.student;
    if (owner?.id !== context_id || !instructor && list.data.can_create || context === 'person' && (list.data.student !== null || list.data.learner?.person_id !== context_id) ||
        !list.data.items.every(itemMatches) || !instructor && list.data.items.some(item => item.state !== 'published') ||
        new Set(list.data.items.map(item => item.id)).size !== list.data.items.length) throw changed();
    const items = list.data.items.filter(item => item.state === 'published').map(publishedHeader);
    return { page, has_more: list.data.has_more, published_count: items.length, items };
  }
  if (!instructor) {
    const detail = learnerDetailShape.safeParse(raw);
    if (!detail.success || detail.data.item.id !== id || detail.data.item.state !== 'published' || !itemMatches(detail.data.item) ||
        detail.data.learner.id !== context_id || detail.data.can_review || (context === 'person' ? detail.data.student !== null || detail.data.learner.person_id !== context_id : detail.data.student?.id !== context_id) ||
        context === 'dependent' && (detail.data.can_write || !raw || typeof raw !== 'object' ||
          !('draft' in raw) || raw.draft !== null || !('files' in raw) || !Array.isArray(raw.files) || raw.files.length !== 0)) throw changed();
    return { ...publishedHeader(detail.data.item), revision: detail.data.item.revision, state: 'published' as const };
  }
  const detail = staffDetailShape.safeParse(raw);
  if (!detail.success || detail.data.context !== context || detail.data.item.id !== id || detail.data.item.state !== 'published' ||
      !itemMatches(detail.data.item) || detail.data.progress.page !== page || detail.data.progress.submitted > detail.data.progress.total ||
      detail.data.progress.needs_review > detail.data.progress.submitted) throw changed();
  return { ...publishedHeader(detail.data.item), revision: detail.data.item.revision, state: 'published' as const, progress: detail.data.progress };
}
