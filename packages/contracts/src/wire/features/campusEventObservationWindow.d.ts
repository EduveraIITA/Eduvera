export interface EventObservationWindow {
  observation_hours_before: number;
  observation_hours_after: number;
}

export interface CampusEventObservationWindowReceipt {
  school_id: string;
  campus_id: string;
  revision: number;
  institution_revision: number;
  request_id: string;
  override: EventObservationWindow | null;
}

export interface CampusEventObservationWindow extends Omit<CampusEventObservationWindowReceipt, "request_id"> {
  institution_default: EventObservationWindow;
}
