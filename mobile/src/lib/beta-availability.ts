import type { WorkspaceManifest } from '../../../packages/contracts/src/workspace';

const parkedPaths = [
  // Operational fee accounts and exact review recovery use their own current
  // manifest and server authority. Keep the separate Finance Insights paused.
  '/areas/insights/finance',
  '/areas/assistant', '/more/account/assistant',
  '/more/simulation',
  '/more/verification',
];
const parkedGoals = new Set(['fees', 'simulation', 'policies', 'assistant', 'verification']);

export function betaDestinationVisible(href: string | null | undefined) {
  if (!href) return true;
  const path = href.split(/[?#]/, 1)[0]!;
  return !parkedPaths.some(parked => path === parked || path.startsWith(parked + '/'));
}

export function betaGoalVisible(key: string, href: string) {
  return key !== 'explore' && !parkedGoals.has(key) && betaDestinationVisible(href);
}

/** Limit discovery while retaining the authoritative manifest for access checks. */
export function betaWorkspace(manifest: WorkspaceManifest): WorkspaceManifest {
  const visible = (item: { href?: string | null }) => betaDestinationVisible(item.href);
  const items = manifest.work.items.filter(visible);
  const removed = manifest.work.items.filter(item => !visible(item));
  const waiting = removed.filter(item => item.direction === 'waiting').length;
  const needs = removed.filter(item => item.direction !== 'waiting');
  const attention = manifest.today.attention;
  const count = (value: number, removedCount: number) => Math.max(0, value - removedCount);
  return {
    ...manifest,
    areas: manifest.areas.filter(visible).map(area => ({ ...area, surfaces: area.surfaces.filter(visible) })),
    more: {
      ...manifest.more,
      setup: manifest.more.setup.filter(visible),
      ...(manifest.more.other ? { other: manifest.more.other.filter(visible) } : {}),
      ...(manifest.more.groups ? { groups: manifest.more.groups.map(group => ({ ...group, items: group.items.filter(visible) })).filter(group => group.items.length > 0) } : {}),
    },
    work: {
      ...manifest.work, items, total: count(manifest.work.total, removed.length),
      ...(manifest.work.completed ? { completed: manifest.work.completed.filter(visible) } : {}),
      ...(manifest.work.counts ? { counts: {
        needs_me: count(manifest.work.counts.needs_me, needs.length), waiting: count(manifest.work.counts.waiting, waiting),
      } } : {}),
    },
    today: {
      ...manifest.today, now: manifest.today.now.filter(visible), next: manifest.today.next.filter(visible),
      ...(manifest.today.priority_ids ? { priority_ids: manifest.today.priority_ids.filter(id => items.some(item => item.id === id)) } : {}),
      ...(manifest.today.completed_automatically ? { completed_automatically: manifest.today.completed_automatically.filter(visible) } : {}),
      attention: {
        total: count(attention.total, needs.length),
        overdue: count(attention.overdue, needs.filter(item => item.urgency === 'overdue').length),
        due_soon: count(attention.due_soon, needs.filter(item => item.urgency === 'due_soon').length),
      },
    },
  };
}
