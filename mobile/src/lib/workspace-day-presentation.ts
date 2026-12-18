import type { WorkspaceEntry, WorkspaceManifest, WorkspaceWorkItem } from '../../../packages/contracts/src/workspace';

export function workspaceEntryDay(entry: WorkspaceEntry, timeZone: string): string | null {
  if (entry.starts_at && Number.isFinite(Date.parse(entry.starts_at))) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(entry.starts_at));
    return ['year', 'month', 'day'].map(kind => parts.find(part => part.type === kind)?.value).join('-');
  }
  return entry.local_date && /^\d{4}-\d{2}-\d{2}$/.test(entry.local_date) ? entry.local_date : null;
}

export function workspaceDayAgenda(manifest: WorkspaceManifest) {
  const zone = manifest.context.operating_time_zone ?? manifest.context.time_zone ?? 'UTC';
  const date = manifest.context.local_date ?? workspaceEntryDay({ id: 'clock', title: 'Clock', starts_at: manifest.generated_at }, zone);
  const today: WorkspaceEntry[] = [];
  const dates = new Map<string, WorkspaceEntry[]>();
  for (const entry of manifest.today.next) {
    const day = workspaceEntryDay(entry, zone);
    if (!day || !date || day <= date) today.push(entry);
    else {
      const entries = dates.get(day) ?? [];
      entries.push(entry);
      dates.set(day, entries);
    }
  }
  return { date, today, future: [...dates.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, entries]) => ({ day, entries })) };
}

export function dailyPriorityWork(manifest: WorkspaceManifest): WorkspaceWorkItem[] {
  const needs = manifest.work.items.filter(item => item.direction !== 'waiting');
  // Older servers supplied the all-open count only. Keep the legacy preview
  // until the exact day priority identities arrive from the current server.
  if (!manifest.today.priority_ids) return needs;
  const byId = new Map(needs.map(item => [item.id, item]));
  return manifest.today.priority_ids.flatMap(id => { const item = byId.get(id); return item ? [item] : []; });
}

export function workCategoryLabel(item: { source_label?: string | null; href?: string | null }) {
  const label = item.source_label?.trim();
  return label ? label.charAt(0).toLocaleUpperCase() + label.slice(1) : 'Other work';
}
