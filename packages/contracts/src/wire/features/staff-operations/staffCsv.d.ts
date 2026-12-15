export type StaffCsvRowLimit = 40;

export interface StaffCsvReceipt {
  command_id: string;
  school_id: string;
  namespace_id: string;
  campus_id: string;
  effective_from: string;
  profiles: { row_number: number; profile_id: string; person_id: string; staff_code: string }[];
}
