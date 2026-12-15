import type { StaffCsvRowLimit } from './wire/features/staff-operations/staffCsv';
export type { StaffCsvReceipt } from './wire/features/staff-operations/staffCsv';

export const staffCsvLimits = { bytes: 64 * 1024, rows: 40 satisfies StaffCsvRowLimit } as const;
export const staffCsvColumns = ['first_name', 'last_name', 'staff_code', 'designation', 'staff_kind', 'employment_type'] as const;
export const staffCsvKinds = ['teaching', 'non_teaching'] as const;
export const staffCsvEmployment = ['full_time', 'part_time', 'contract', 'unspecified'] as const;
