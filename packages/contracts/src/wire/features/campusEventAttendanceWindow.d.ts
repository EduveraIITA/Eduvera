export interface EventAttendanceWindow {
  event_entry_hours_before: number;
  event_staff_hours_after: number;
}

export interface CampusEventAttendanceWindowReceipt {
  school_id: string;
  campus_id: string;
  revision: number;
  institution_revision: number;
  request_id: string;
  override: EventAttendanceWindow | null;
}

export interface CampusEventAttendanceWindow extends Omit<CampusEventAttendanceWindowReceipt, "request_id"> {
  institution_default: EventAttendanceWindow;
}
