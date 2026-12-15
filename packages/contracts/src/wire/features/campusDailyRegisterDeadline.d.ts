export interface CampusDailyRegisterDeadlineReceipt {
  school_id: string;
  campus_id: string;
  revision: number;
  institution_revision: number;
  request_id: string;
  institution_time_zone: string;
  campus_time_zone: string;
  override: { cutoff: string } | null;
}

export interface CampusDailyRegisterDeadline extends Omit<CampusDailyRegisterDeadlineReceipt, 'request_id'> {
  institution_default: { cutoff: string };
}
