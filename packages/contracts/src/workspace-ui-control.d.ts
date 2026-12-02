export type WorkspaceUiCommand =
  | { id: string; kind: 'open'; feature: string; href: string }
  | { id: string; kind: 'inspect'; feature: string }
  | { id: string; kind: 'act'; feature: string; observationRevision: string; controlId: string; value?: string | boolean };

export type WorkspaceUiControlKind = 'button' | 'text' | 'date' | 'select' | 'checkbox' | 'row' | 'table' | 'dialog';
export type WorkspaceUiControl = {
  id: string;
  label: string;
  kind: WorkspaceUiControlKind;
  enabled: boolean;
  value?: string | boolean;
  choices?: { value: string; label: string }[];
};
export type WorkspaceUiObservation = {
  feature: string;
  href: string;
  revision: string;
  title: string;
  controls: WorkspaceUiControl[];
  summary?: string;
};
export type WorkspaceUiResult = {
  id: string;
  status: 'applied' | 'blocked' | 'stopped' | 'stale';
  observation?: WorkspaceUiObservation;
  error?: string;
};

type AssignmentWorkAdmission = {
  assignmentId: string;
  learnerId: string;
  contextKind: 'class_term' | 'learning_offering';
  expectedDraftRevision: number;
  expectedAssignmentRevision: number;
  manifestHash: string;
};

export type WorkspaceUiEffectAdmission = {
  kind: 'homework_completion';
  commandId: string;
  expectedCompleted: boolean;
  completionRevision: string | null;
} | (AssignmentWorkAdmission & { kind: 'assignment_draft_save'; commandId: string; bodyHash: string });
export type WorkspaceUiEffectClaim = { thread_id: string; run_id: string; root_id: string; call_id: string };
export type WorkspaceUiReviewVersion = '1' | '2' | '3' | '4' | '5';
export type WorkspaceUiReviewAdmission =
  | { kind: 'campus_creation'; actionId: string; name: string; expiresAt: string }
  | { kind: 'diary_acknowledgement'; actionId: string; itemId: string; studentId: string; sourceRevision: string; expiresAt: string }
  | { kind: 'report_release_review'; actionId: string; batchId: string; expectedRevision: number; note: string; expiresAt: string }
  | { kind: 'facilities_report'; actionId: string; location: string; problem: string; intakeRevision: number; expiresAt: string }
  | (AssignmentWorkAdmission & { kind: 'assignment_submit'; actionId: string; attemptId: string; expiresAt: string });
