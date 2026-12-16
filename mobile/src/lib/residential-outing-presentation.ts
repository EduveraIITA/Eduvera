import type { ResidentialOuting } from '../../../packages/contracts/src/wire/features/departure/residential-outings';
import { campusTimeRange } from './campus-time-range';
import { formatCampusDateTime } from './browser-temporal';

const states: Record<ResidentialOuting['state'], string> = {
  submitted: 'Waiting for review', approved: 'Approved', declined: 'Declined',
  withdrawn: 'Withdrawn', cancelled: 'Cancelled', away: 'Away', returned: 'Returned',
};

export function residentialOutingPresentation(outing: ResidentialOuting) {
  const detail = [
    `Pickup ${campusTimeRange(outing.pickup_from, outing.pickup_until, outing.timezone)}`,
    `Return by ${formatCampusDateTime(outing.return_by, outing.timezone)}`,
    outing.destination?.trim() ? `Destination: ${outing.destination.trim()}` : null,
    outing.reason?.trim() ? `Reason: ${outing.reason.trim()}` : null,
    outing.decision_note?.trim() ? `${outing.state === 'withdrawn' ? 'Withdrawal note' : 'Campus response'}: ${outing.decision_note.trim()}` : null,
    outing.returned_at ? `Returned ${formatCampusDateTime(outing.returned_at, outing.timezone)}` : null,
  ].filter(Boolean).join('\n');
  return { detail, status: outing.overdue ? 'Return overdue' : states[outing.state] };
}
