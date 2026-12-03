export function assignmentDraftInput(body: string, revision: number) {
  return { expected_revision: revision, body };
}

export function assignmentSubmitInput(revision: number, attemptId: string) {
  return { expected_revision: revision, attempt_id: attemptId };
}

