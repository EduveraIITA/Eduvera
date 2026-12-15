export type CampusPolicyRule = 'terms' | 'qr' | 'event' | 'observation' | 'deadline';
export const campusPolicyPath = '/areas/timetable/campus-rules';

export function campusPolicyHref({ campusId, rule }: { campusId?: string; rule?: CampusPolicyRule } = {}) {
  const params = new URLSearchParams();
  if (campusId) params.set('campus_id', campusId);
  if (rule) params.set('rule', rule);
  return campusPolicyPath + (params.size ? '?' + params : '');
}
