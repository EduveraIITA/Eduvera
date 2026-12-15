import { placeCodeLabel } from './workspace-labels';

type Place = { id: string; name: string; code?: string; parent_space_id?: string | null; campus_id?: string };

export function campusPlaceAncestors<T extends Place>(place: T, places: readonly T[]) {
  const ancestors: T[] = [], seen = new Set([place.id]);
  let parentId = place.parent_space_id;
  while (parentId && !seen.has(parentId)) {
    const parent = places.find(row => row.id === parentId && row.campus_id === place.campus_id);
    if (!parent) break;
    seen.add(parent.id);
    ancestors.unshift(parent);
    parentId = parent.parent_space_id;
  }
  return ancestors;
}

export function campusPlaceLabel(place: Place, places: readonly Place[], campuses: readonly { id: string; name: string }[] = []) {
  const names = [...campusPlaceAncestors(place, places).map(parent => parent.name), place.name];
  const campus = campuses.find(row => row.id === place.campus_id);
  if (campus) names.unshift(campus.name);
  const code = place.code && placeCodeLabel(place.code);
  return names.join(' › ') + (code ? ` (${code})` : '');
}

export function campusPlaceTypeLabel(kind: string) {
  return kind.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
