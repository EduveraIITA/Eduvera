import { workspaceAssignmentResponse, workspaceUiId } from '../../../packages/contracts/src/workspace-ui-protocol';
import type { AssignmentFile, AssignmentWork } from '../../../packages/contracts/src/wire/features/learning/assignmentApi';
import { assignmentBrowseDetailMatches } from './LearningAssignmentBrowseControls';

export type AssignmentWorkOwner = { scope: 'self' | 'person'; learnerId: string; schoolId: string; assignmentId: string };
type DraftBasis = { body: string; revision: number; manifestHash: string };

export function assignmentDraftBasis(work: AssignmentWork, owner: AssignmentWorkOwner): DraftBasis | undefined {
  if (!assignmentBrowseDetailMatches(work, owner.scope, owner.schoolId, owner.learnerId, owner.assignmentId, 1) ||
      !work.draft || !workspaceAssignmentResponse(work.draft.body) || !Number.isSafeInteger(work.draft.revision) || work.draft.revision < 0 ||
      !Array.isArray(work.files) || work.files.length > 3 || !Array.isArray(work.attempts)) return;
  if (!work.files.every(file => workspaceUiId(file.id) && /^[0-9a-f]{64}$/u.test(file.sha256) &&
      Number.isSafeInteger(file.size_bytes) && file.size_bytes > 0) || new Set(work.files.map(file => file.id)).size !== work.files.length) return;
  const manifestHash = 'draft_manifest_hash' in work ? work.draft_manifest_hash : undefined;
  if (typeof manifestHash !== 'string' || !/^[0-9a-f]{64}$/u.test(manifestHash)) return;
  return { body: work.draft.body, revision: work.draft.revision, manifestHash };
}

export function assignmentDraftManifest(body: string, files: readonly AssignmentFile[]) {
  return JSON.stringify({ body, files: files.map(({ id, sha256, size_bytes }) => ({ id, sha256, size_bytes })) });
}

export function assignmentDraftInput(body: string, revision: number) {
  return { expected_revision: revision, body };
}

export function assignmentSubmitInput(revision: number, attemptId: string) {
  return { expected_revision: revision, attempt_id: attemptId };
}

export function assignmentWorkReceiptMatches(receipt: unknown, owner: AssignmentWorkOwner, revision: number): boolean {
  if (!receipt || typeof receipt !== 'object' || !('id' in receipt) || !('revision' in receipt) ||
      receipt.id !== owner.assignmentId || receipt.revision !== revision) return false;
  return owner.scope === 'person' ? 'person_id' in receipt && receipt.person_id === owner.learnerId
    : 'student_id' in receipt && receipt.student_id === owner.learnerId;
}

export function assignmentSubmitReceiptMatches(receipt: unknown, owner: AssignmentWorkOwner, revision: number, attemptId: string, manifestHash: string) {
  if (!assignmentWorkReceiptMatches(receipt, owner, revision)) return;
  const result = receipt as Record<string, unknown>;
  if (result.attempt_id !== attemptId || result.manifest_hash !== manifestHash ||
      typeof result.attempt_number !== 'number' || !Number.isSafeInteger(result.attempt_number) || result.attempt_number < 1 ||
      typeof result.submitted_at !== 'string' || !Number.isFinite(Date.parse(result.submitted_at))) return;
  return { attemptNumber: result.attempt_number, submittedAt: result.submitted_at };
}
