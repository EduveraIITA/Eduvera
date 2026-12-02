export const staffAssignmentsSurface = '/areas/responsibilities/mine';
export const staffLeaveReviewSurface = '/areas/responsibilities/leave';
export const staffAssignmentsProjectionHref = `${staffAssignmentsSurface}?projection_only=1`;
export const staffLeaveReviewProjectionHref = `${staffLeaveReviewSurface}?projection_only=1&view=review`;

const staffAssignments = { feature_id: 'responsibilities.mine', label: 'My responsibilities' } as const;
const staffLeaveReview = { feature_id: 'responsibilities.leave', label: 'Staff leave review' } as const;
export type StaffProjectionFeature = typeof staffAssignments | typeof staffLeaveReview;

/** The browsing owner has no record, history, or attention selectors in its route. */
export function staffProjectionFeatureForHref(href: string): StaffProjectionFeature | undefined {
  const [path, query, extra] = href.split('?');
  if (!query || extra !== undefined || href.length > 600) return;
  const params = new URLSearchParams(query);
  if (params.toString() !== query || params.get('projection_only') !== '1') return;
  if (path === staffAssignmentsSurface && params.size === 1) return staffAssignments;
  if (path === staffLeaveReviewSurface && params.size === 2 && params.get('view') === 'review') return staffLeaveReview;
}
