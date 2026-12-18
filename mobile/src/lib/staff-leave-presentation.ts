import { formatCampusDateTime } from './browser-temporal';
import type { CoverageTask } from '../../../packages/contracts/src/wire/features/staff-operations/api';

export function coverTimeLabel({ starts_at, ends_at, time_zone }: Pick<CoverageTask, 'starts_at' | 'ends_at' | 'time_zone'>) {
  if (!starts_at || !ends_at) return '';
  return [`${starts_at.slice(0, 5)}–${ends_at.slice(0, 5)}`, time_zone].filter(Boolean).join(' · ');
}

export function coverOfferState(task: Pick<CoverageTask, 'status' | 'offer_route_status' | 'offer_response_overdue' | 'offer_response_due_at' | 'time_zone'>) {
  const overdue = task.status === 'offered' && task.offer_response_overdue === true;
  const expired = task.status === 'open' && task.offer_route_status === 'expired';
  const withdrawn = task.status === 'open' && task.offer_route_status === 'cancelled';
  return {
    overdue, expired, withdrawn,
    canRespond: task.status === 'offered' && !overdue,
    canOffer: ['open', 'declined'].includes(task.status) || overdue,
    deadline: task.status === 'offered' && task.offer_route_status === 'offered' && task.offer_response_due_at
      ? formatCampusDateTime(task.offer_response_due_at, task.time_zone ?? 'UTC') : null,
  };
}

/** Presentation only. The server's readiness and policy checks remain authoritative. */
export function staffLeaveSetup(reason: string | null | undefined, hasBalances: boolean) {
  const missingRoute = reason === 'No confirmed decision route is effective for staff leave.';
  if (!hasBalances && missingRoute) return {
    warning: null,
    emptyTitle: 'Leave is not set up yet',
    emptyMessage: 'Ask your institution’s office to set up a leave policy and confirm who reviews requests.',
  };
  return {
    warning: missingRoute ? 'A leave reviewer needs to be confirmed before you can submit.' : reason || 'A leave reviewer must be assigned before you can submit.',
    emptyTitle: 'No leave policy available',
    emptyMessage: 'Ask your institution’s office to check the leave policy for this academic year.',
  };
}
