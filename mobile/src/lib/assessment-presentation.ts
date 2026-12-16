export { campusTimeRange as assessmentTimeRange } from './campus-time-range';

/** Keep distinct names, but avoid repeating the same course and subject. */
export function assessmentContextLabel(className: string, subjectName: string, cycleName: string) {
  const context = [className, subjectName].map(value => value.trim()).filter(Boolean);
  const distinct = context.length === 2 && context[0]!.replace(/\s+/gu, ' ').toLocaleLowerCase() === context[1]!.replace(/\s+/gu, ' ').toLocaleLowerCase() ? [context[0]!] : context;
  return [...distinct, cycleName.trim()].filter(Boolean).join(' · ');
}

export function assessmentResultsSummary(status: string, results: readonly {outcome: string}[], evidence: string) {
  if (!results.length && (status === 'draft' || status === 'scheduled')) return 'Marking has not opened.';
  if (!results.length) return `No results recorded · ${evidence === 'none' ? 'Evidence not collected' : `Evidence ${evidence}`}`;
  return `${results.filter(result => result.outcome !== 'unrecorded').length} of ${results.length} recorded · ${evidence === 'none' ? 'Evidence not collected' : `Evidence ${evidence}`}`;
}
