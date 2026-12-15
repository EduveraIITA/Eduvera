import type { WorkspaceCampusChoice } from './workspace-campus-context';

interface ClassChoice { id: string; name: string; campus_id?: string | null }

export function timetableClassChoices(classes: readonly ClassChoice[], campuses: readonly WorkspaceCampusChoice[] | undefined, campusId: string, exactClass?: string) {
  const names = new Map(campuses?.map(campus => [campus.id, campus.name]));
  const available = !campusId || names.has(campusId);
  return classes.filter(row => row.id === exactClass || available && (!campusId || row.campus_id === campusId))
    .map(row => {
      const name = row.campus_id ? names.get(row.campus_id) : undefined;
      return { value: row.id, label: name ? `${row.name} · ${name}` : row.name };
    });
}

export function timetableCampusRoute(campusId: string, followsShared: boolean) {
  return { campus_id: campusId, campus_context: followsShared ? 'shared' : 'exact' };
}

export function timetableCampusParams(params: URLSearchParams, exactFocus: boolean) {
  if (!exactFocus || params.has('campus_context') || params.has('campus_id')) return params;
  const exact = new URLSearchParams(params);
  exact.set('campus_context', 'exact');
  return exact;
}
