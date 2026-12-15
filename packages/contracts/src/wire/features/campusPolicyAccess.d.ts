export interface CampusPolicyAccess {
  school_id: string;
  campuses: Array<{ id: string; name: string; term_windows: boolean; qr_check_in: boolean; event_attendance_window?: boolean; daily_register_deadline?: boolean; event_observation_window?: boolean }>;
  terms: Array<{ id: string; name: string; academic_year: string }>;
}
