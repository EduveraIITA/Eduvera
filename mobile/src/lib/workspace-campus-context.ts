export type WorkspaceCampusChoice = { readonly id: string; readonly name: string };

export const workspaceCampusContextKey = 'campus_context';

export function workspaceCampusFollowsShared(params: URLSearchParams) {
  const markers = params.getAll(workspaceCampusContextKey);
  if (params.getAll('campus_id').length > 1 || markers.length > 1) return false;
  if (markers.length === 0) return !params.has('campus_id');
  return markers[0] === 'shared' || /^[0-9]+$/.test(markers[0]!);
}

/** A branch embedded in an exact link wins. Shared links retain a fallback for reload. */
export function workspaceCampusForView(
  params: URLSearchParams,
  shared: string | undefined,
  canInherit = true,
) {
  const choices = params.getAll('campus_id');
  const markers = params.getAll(workspaceCampusContextKey);
  if (choices.length > 1 || markers.length > 1) return undefined;
  const explicit = choices[0];
  if (canInherit && shared !== undefined && workspaceCampusFollowsShared(params)) return shared;
  return explicit ?? '';
}

export function committedWorkspaceCampus(
  href: string,
  pending: { marker: string; campusId: string },
  campuses: readonly WorkspaceCampusChoice[],
): string | undefined {
  const params = new URL(href, 'https://thatcampus.invalid').searchParams;
  const campus = params.get('campus_id');
  // Expo's global href serializes a removed setParams value as the literal
  // "undefined". Only treat it as absent when confirming an exact clear.
  const actualCampus = !pending.campusId && campus === 'undefined' ? '' : campus ?? '';
  if (params.getAll(workspaceCampusContextKey).length !== 1 || params.get(workspaceCampusContextKey) !== pending.marker ||
    params.getAll('campus_id').length > 1 || actualCampus !== pending.campusId) return undefined;
  return !pending.campusId || campuses.some(campus => campus.id === pending.campusId) ? pending.campusId : undefined;
}
