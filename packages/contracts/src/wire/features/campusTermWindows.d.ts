export interface CampusTermDates {
  starts_on: string;
  ends_on: string;
}

export interface CampusTermWindow {
  school_id: string;
  campus_id: string;
  term_id: string;
  revision: number;
  term_revision: number;
  override: CampusTermDates | null;
  institution_term: CampusTermDates;
}

export interface CampusTermWindowReceipt extends Omit<CampusTermWindow, 'institution_term'> {
  request_id: string;
}
export interface DayPlanTermIssue {
  period_number: number;
  campus_name: string | null;
  starts_on: string;
  ends_on: string;
}

