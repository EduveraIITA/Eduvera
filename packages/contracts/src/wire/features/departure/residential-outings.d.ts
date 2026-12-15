export type ResidentialOutingState = 'submitted' | 'approved' | 'declined' | 'withdrawn' | 'cancelled' | 'away' | 'returned';
export type ResidentialOutingDecision = 'approve' | 'decline' | 'withdraw' | 'cancel';

export interface ResidentialOuting {
  id: string;
  student_id: string;
  student_name: string;
  stay_id: string;
  authority_id: string;
  timezone: string;
  pickup_from: string;
  pickup_until: string;
  return_by: string;
  destination: string;
  reason: string;
  state: ResidentialOutingState;
  revision: number;
  decision_note: string | null;
  departed_at: string | null;
  returned_at: string | null;
  overdue: boolean;
  pickup_plan_id?: string | null;
  pickup_href?: string;
}

export interface ResidentialOutingFamily {
  can_request: boolean;
  timezone: string;
  authorities: { id: string; label: string }[];
  outings: ResidentialOuting[];
}

export interface ResidentialOutingReceipt {
  id: string;
  revision: number;
  state: ResidentialOutingState;
}

/** Gate receives only the matching outing reference and custody deadline. */
export interface ResidentialOutingGateReference {
  id: string;
  revision: number;
  state: 'approved' | 'away';
  return_by: string;
  timezone: string;
}

export interface ResidentialOutingPickupItem {
  id: string;
  revision: number;
  student_id: string;
  student_name: string;
  collector_name: string;
  service_date: string;
  pickup_from: string;
  pickup_until: string;
  timezone: string;
  disposition: 'prepare' | 'link_existing' | 'prepared' | 'ready' | 'conflict';
  plan: { id: string; revision: number } | null;
}

export interface ResidentialOutingPickupReceipt extends ResidentialOutingReceipt {
  command_id: string;
  pickup_plan_id: string;
  pickup_plan_revision: number;
}
