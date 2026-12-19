import type { CampusSceneDirectory } from '../../../packages/contracts/src/campus-scenes/contracts';
import type { WorkspaceManifest } from '../../../packages/contracts/src/workspace';

export function todayCampusAllowed(manifest: WorkspaceManifest | null): boolean {
  if (!manifest) return false;
  return [...(manifest.more.groups?.flatMap(group => group.items) ?? []), ...manifest.more.setup, ...(manifest.more.other ?? [])]
    .some(item => item.key === 'virtual-campus' && item.href === '/more/virtual-campus');
}

/** One authorized campus, never a combined drawing across campuses. An exact
 * selection cannot fall through to another campus. Older directories can be
 * confirmed with a normal published-scene read. */
export function todayPublishedCampus(directory: CampusSceneDirectory | undefined, requested: string | null | undefined) {
  const rows = Array.isArray(directory?.campuses) ? directory.campuses : [];
  const valid = rows.filter(row => !!row && typeof row.id === 'string' && row.id.length > 0 && typeof row.name === 'string' && (row.has_published_scene === undefined || typeof row.has_published_scene === 'boolean'));
  const counts = new Map<string, number>();
  valid.forEach(row => counts.set(row.id, (counts.get(row.id) ?? 0) + 1));
  const unique = valid.filter(row => counts.get(row.id) === 1);
  if (requested) return unique.find(row => row.id === requested && row.has_published_scene !== false);
  const published = unique.filter(row => row.has_published_scene === true);
  if (published.length) return published.find(row => row.is_primary) ?? published[0];
  const unknown = unique.filter(row => row.has_published_scene === undefined);
  return unknown.find(row => row.is_primary) ?? unknown[0];
}
