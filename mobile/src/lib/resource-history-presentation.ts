import type { ResourcePart, ResourceReceipt } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import { workspaceStatusLabel } from './workspace-labels';

const titles: Record<string, string> = {
  issued: 'Issued', return_recorded: 'Return recorded', return_corrected: 'Return corrected',
  due_changed: 'Due date changed', question_asked: 'Question asked', replied: 'Reply recorded',
  resolved: 'Question resolved', custody_changed: 'Custodian changed',
};

export function resourceReceiptTitle(action: string) {
  return titles[action] ?? workspaceStatusLabel(action);
}

export function resourceReceiptDetail(receipt: ResourceReceipt, parts: readonly ResourcePart[], date: (value: string) => string, dueDate = date) {
  const observedLabel = receipt.action === 'issued' ? 'Issued' :
    receipt.action === 'return_recorded' ? 'Received' : 'Observed';
  return [
    `${receipt.actor_label} · Recorded ${date(receipt.recorded_at)}`,
    receipt.observed_at ? `${observedLabel} ${date(receipt.observed_at)}` : '',
    receipt.previous_due_at ? `Previously due ${dueDate(receipt.previous_due_at)}` : '',
    receipt.due_at ? `Due ${dueDate(receipt.due_at)}` : '',
    receipt.parts.map(part => `${parts.find(value => value.id === part.part_id)?.label ?? 'Loan part'} · ${part.quantity} · ${part.condition === 'held' ? 'Needs checking' : part.condition}`).join('\n'),
    receipt.supersedes_receipt_id ? 'Corrects an earlier return; original evidence retained.' : '',
    receipt.note || receipt.reason || '',
  ].filter(Boolean).join('\n');
}
