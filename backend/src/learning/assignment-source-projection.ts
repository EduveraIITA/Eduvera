import { ConflictException } from '@nestjs/common';
import { z } from 'zod';

const assignmentContext=z.enum(['class','offering','self','dependent','person']);
const instructorScope=(scope:z.infer<typeof assignmentContext>):scope is 'class'|'offering'=>scope==='class'||scope==='offering';
const pageNumber=z.number().int().min(1).max(10_000);
export const assignmentSourceSchema=z.strictObject({
  context:assignmentContext,context_id:z.uuid(),page:pageNumber,id:z.uuid().optional(),
}).refine(input=>!input.id||instructorScope(input.context)||input.page===1);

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
  const request = assignmentSourceSchema.safeParse(input);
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
