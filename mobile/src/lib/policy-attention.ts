import type { PublishedPolicy } from '../../../packages/contracts/src/wire/features/governance/api';

export interface PolicyAttentionProof { notificationId: string; openedTarget: string; cleanHref: string; key: string }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function selectedPublishedPolicy(query: URLSearchParams, policies: readonly PublishedPolicy[]): PublishedPolicy | undefined {
  const id = query.get('policy'), revision = query.get('policy_revision'), notice = query.get('attention_notification_id');
  if (query.getAll('policy').length !== 1 || !id || !uuid.test(id) ||
      query.getAll('policy_revision').length > 1 || query.getAll('attention_notification_id').length > 1 ||
      (notice !== null && (!uuid.test(notice) || revision === null))) return undefined;
  if (revision !== null && (!/^[1-9][0-9]*$/.test(revision) || !Number.isSafeInteger(Number(revision)))) return undefined;
  return policies.find(policy => policy.id === id && (revision === null || policy.revision === Number(revision)));
}

/** Opening a different publication or a changed revision cannot clear attention. */
export function policyAttentionProof(href: string, policies: readonly PublishedPolicy[]): PolicyAttentionProof | null {
  const [target, hash = ''] = href.split('#'), [path, search = ''] = target!.split('?');
  if (path !== '/more/policies') return null;
  const query = new URLSearchParams(search);
  const notificationId = query.get('attention_notification_id'), selected = selectedPublishedPolicy(query, policies);
  if (!notificationId || !selected) return null;
  query.delete('attention_notification_id');
  return { notificationId, openedTarget: target!, cleanHref: `${path}?${query}${hash ? `#${hash}` : ''}`, key: JSON.stringify([target, selected.id, selected.revision]) };
}

export function policyAcknowledgementMatches(value: unknown, policy: Pick<PublishedPolicy, 'id'>, actorId: string, schoolId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && uuid.test(record.id) && record.policy_version_id === policy.id && record.user_id === actorId && record.school_id === schoolId && typeof record.acknowledged_at === 'string' && Number.isFinite(Date.parse(record.acknowledged_at));
}
