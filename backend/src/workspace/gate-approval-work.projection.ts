import type { VisitorApprovalWorkRecord } from '../gate/gate.service.js';
import { gateVisitorHref, visitorApprovalHref } from '../gate/gate.rules.js';
import type { WorkspaceWorkRecord } from './workspace.contracts.js';

export function visitorApprovalWork(item: VisitorApprovalWorkRecord, direction: 'needs_me' | 'waiting'): WorkspaceWorkRecord {
  const waiting = direction === 'waiting';
  const unavailable = waiting && !item.host.available;
  return {
    id: `gate-visitor-approval:${direction}:${item.id}`,
    kind: 'request', direction, urgency: 'normal',
    title: 'Visitor approval',
    state: unavailable ? 'route_unavailable' : waiting ? 'waiting_for_review' : 'action_required',
    status_label: unavailable ? 'Host access is unavailable' : waiting ? `Waiting for ${item.host.label}` : 'Waiting for your decision',
    href: waiting ? gateVisitorHref(item.id) : visitorApprovalHref(item.school_id, item.id),
    action_label: waiting ? 'Check visitor status' : 'Review visitor',
    source_label: 'In & Out',
    source: { domain: 'gate', kind: 'gate_visitor', id: item.id, action: waiting ? 'await_host_decision' : 'decide', revision: item.revision },
    owner: { user_id: item.host.available ? item.host.user_id : null, label: item.host.label },
    created_at: item.created_at,
    tone: unavailable ? 'attention' : 'neutral',
  };
}
