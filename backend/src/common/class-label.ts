export function classLabel(row: { grade: string; section: string; cohort_kind?: string }) {
  return [row.cohort_kind === 'coaching_batch' ? '' : 'Class', row.grade, row.section].filter(Boolean).join(' ');
}
