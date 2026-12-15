import { apiFetch } from './api';

export async function discardPeopleReview(
  kind: 'enrollment-reviews' | 'enrollment-change-reviews',
  id: string,
  assertCurrent: () => void,
): Promise<'discarded' | 'committed'> {
  assertCurrent();
  const result = await apiFetch<{ id: string; status: string }>(`/api/v1/people/${kind}/${encodeURIComponent(id)}/discard`, {
    method: 'POST',
    body: '{}',
  });
  assertCurrent();
  if (result.id !== id || (result.status !== 'discarded' && result.status !== 'committed')) {
    throw new Error('The enrollment review outcome could not be confirmed. Its details were kept.');
  }
  return result.status;
}
