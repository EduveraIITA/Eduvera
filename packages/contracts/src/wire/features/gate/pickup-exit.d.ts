export interface GatePickupExitReview {
  handover_id: string;
  plan_revision: number;
  outing: { id: string; revision: number } | null;
}

export interface GatePickupExitReceipt extends GatePickupExitReview {
  replacement_plan_id: string;
  replacement_state: 'planned' | 'exception';
}
