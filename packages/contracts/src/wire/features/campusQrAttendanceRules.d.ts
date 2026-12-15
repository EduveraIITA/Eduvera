export interface CampusQrAttendanceWindow {
  opens_before_minutes: number;
  closes_after_minutes: number;
}

export interface CampusQrAttendanceRules {
  school_id: string;
  campus_id: string;
  revision: number;
  institution_revision: number;
  override: CampusQrAttendanceWindow | null;
  institution_default: CampusQrAttendanceWindow;
}

export interface CampusQrAttendanceRuleReceipt {
  school_id: string;
  campus_id: string;
  revision: number;
  institution_revision: number;
  request_id: string;
  override: CampusQrAttendanceWindow | null;
}

