
export type ResourceQuestionEditor = 'question' | 'claim';
export type ResourceQuestionDetails = {
  kind: 'question' | 'returned_claim';
  note: string;
  claimed_return_at: string | null;
};
export function resourceQuestionInstant(value: string, issuedAt: string, observedNow: string) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/u.test(value)) return false;
  const calendarDay = value.slice(0, 10);
  const midnight = Date.parse(`${calendarDay}T00:00:00Z`);
  const instant = Date.parse(value), issued = Date.parse(issuedAt), now = Date.parse(observedNow);
  return Number.isFinite(midnight) && new Date(midnight).toISOString().slice(0, 10) === calendarDay &&
    Number.isFinite(instant) && instant >= issued && instant <= now;
}

export function resourceQuestionDetails(editor: ResourceQuestionEditor, note: string, claimedAt: string, now: string, issuedAt: string): ResourceQuestionDetails | undefined {
  const message = note.trim();
  if (message.length < 3 || message.length > 1000) return;
  if (editor === 'claim' && !resourceQuestionInstant(claimedAt, issuedAt, now)) return;
  return { kind: editor === 'claim' ? 'returned_claim' : 'question', note: message, claimed_return_at: editor === 'claim' ? claimedAt : null };
}

