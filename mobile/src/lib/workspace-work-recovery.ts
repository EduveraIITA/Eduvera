import type { WorkspaceArea, WorkspaceWorkItem } from '../../../packages/contracts/src/workspace';

/** Work IDs are opaque projection identities, including domain-prefixed IDs. */
export function workspaceWorkRecoveryId(item: unknown, unavailable?: unknown): string | null {
  if (typeof item !== 'string' || !item || item.length > 512 || item !== item.trim() || /[\u0000-\u001f\u007f]/.test(item)) return null;
  if (unavailable !== undefined && unavailable !== 'source' && unavailable !== 'route') return null;
  return item;
}

const recoveryAreas: Record<string, string> = {
  attendance: 'attendance', academic_attendance: 'attendance', assessments: 'assessments',
  learning_elective: 'fees', finance: 'fees', facilities: 'facilities', transport: 'departure',
  departure: 'departure', staff_operations: 'responsibilities',
};

/** Call only with the normalized manifest already verified for the current scope. */
export function workspaceWorkRecovery(items: readonly WorkspaceWorkItem[], selectedId: string | null | undefined, areas: readonly WorkspaceArea[] = []) {
  const id = workspaceWorkRecoveryId(selectedId);
  if (!id) return null;
  const selected = items.find(item => item.id === id);
  const reason = selected ? new URL(selected.href, 'https://thatcampus.invalid').searchParams.get('unavailable') : null;
  const domain = selected?.source?.domain ?? selected?.source_label?.replaceAll(' ', '_') ?? '';
  const area = areas.find(entry => entry.key === recoveryAreas[domain]);
  return selected ? {
    title: selected.title,
    explanation: reason === 'route'
      ? 'This task has no current screen. Check its owning area or contact the responsible campus team.'
      : 'The linked record could not be confirmed. Check its owning area or contact the responsible campus team.',
    status: selected.status_label ?? null,
    ...(area ? { area: { href: area.href, label: area.label } } : {}),
  } : {
    title: 'This item is no longer in your current queue',
    explanation: 'Refresh Work for current tasks. Open the original record to confirm its outcome if you still have access.',
    status: null,
  };
}
