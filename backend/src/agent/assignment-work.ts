import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { assignmentLimits, learnerDraft } from '../learning/learning-assignment.contracts.js';
import { projectWorkspaceAssignmentBasis, type assignmentSourceSchema } from '../learning/assignment-source-projection.js';
import type { WorkflowSkill } from './agent-skills.js';

export const ASSIGNMENT_WORK_READ = 'assignment_work_basis';
export const assignmentDraftCapability = 'save_assignment_draft';
export const assignmentSubmitCapability = 'submit_assignment';

export const assignmentWorkflowSkill: WorkflowSkill = {
  id: 'assignment-workflow', revision: 1,
  steps: [
    {
      requires: ['workspace_learning_assignments'],
      guidance: 'Resolve the published assignment and its current status in the authorized learner, class or offering context. Keep the instructions and due date separate from progress or submitted evidence.',
    },
    {
      requires: [assignmentDraftCapability],
      guidance: 'Preserve the learner’s exact response in the private draft. Distinguish a recorded draft-save receipt from handing in.',
    },
    {
      requires: [assignmentSubmitCapability],
      guidance: 'For handing in, resolve the exact assignment and review the current saved draft and attachment manifest through the supported flow. Keep the review decision with the user and use its receipt to establish submission.',
    },
  ],
};

const manifestHash = z.string().regex(/^[a-f0-9]{64}$/u);
const files = z.array(z.object({ original_name: z.string().max(255), size_bytes: z.number().int().nonnegative() })).max(assignmentLimits.files);
const ownedWork = z.object({
  context: z.literal('learner'),
  item: z.object({ id: z.uuid(), context_kind: z.enum(['class_term','learning_offering']), title: z.string().max(180),
    revision: z.number().int().positive(), submission_mode: z.enum(['text','files','either']) }),
  draft: z.object({ revision: z.number().int().nonnegative(), body: learnerDraft.shape.body }),
  draft_manifest_hash: manifestHash, files, can_write: z.boolean(), can_submit: z.boolean(),
});

export const assignmentWorkBasis = z.object({
  id:z.uuid(), title:z.string().max(180), context_kind:z.enum(['class_term','learning_offering']),
  assignment_revision:z.number().int().positive(), draft_revision:z.number().int().nonnegative(),
  manifest_hash:manifestHash, attachment_count:z.number().int().min(0).max(assignmentLimits.files),
  has_response:z.boolean(), can_write:z.boolean(), can_submit:z.boolean(),
  submission_mode:z.enum(['text','files','either']),
}).strict();

/** The same owning read backs initial review, exact dispatch and source recovery. */
export function assignmentWorkProjection(raw: unknown, source: z.infer<typeof assignmentSourceSchema>, schoolId: string, studentId: string | null) {
  if (!source.id || source.context!=='self' && source.context!=='person') throw new ConflictException('Open your own exact assignment first.');
  projectWorkspaceAssignmentBasis(raw,source,schoolId,studentId);
  const parsed=ownedWork.safeParse(raw);
  if (!parsed.success || parsed.data.item.context_kind!==(source.context==='self'?'class_term':'learning_offering')) {
    throw new ConflictException('Current saved work could not be checked for this assignment.');
  }
  const {item,draft}=parsed.data;
  return {
    basis:assignmentWorkBasis.parse({id:item.id,title:item.title,context_kind:item.context_kind,assignment_revision:item.revision,draft_revision:draft.revision,
      manifest_hash:parsed.data.draft_manifest_hash,attachment_count:parsed.data.files.length,has_response:!!draft.body.trim(),
      can_write:parsed.data.can_write,can_submit:parsed.data.can_submit,submission_mode:item.submission_mode}),
    // This presentation is only for the authenticated learner's pending human review.
    preview:{title:item.title,revision:draft.revision,response:draft.body,files:parsed.data.files},
  };
}
