import type { OrganizationNode, StaffPerson } from '../../../packages/contracts/src/wire/features/organization/api';
import { organizationAncestors } from '../lib/organization-path';
import { setupUuid } from './SetupCommandPolicy';
export function organizationDescendants(nodes: readonly OrganizationNode[], id: string) { const found = new Set([id]); let changed = true; while (changed) { changed = false; for (const node of nodes) if (node.parent_id && found.has(node.parent_id) && !found.has(node.id)) { found.add(node.id); changed = true; } } return found; }
export function organizationParentOptions(nodes: readonly OrganizationNode[], selectedId: string) {
  const excluded = organizationDescendants(nodes, selectedId), byId = new Map(nodes.map(node => [node.id, node]));
  const choices = nodes.filter(node => !excluded.has(node.id)).map(node => {
    const ancestors = organizationAncestors(node, byId);
    return { value: node.id, label: ancestors ? [...ancestors.map(parent => parent.name), node.name].join(' › ') : `${node.name} · path unavailable` };
  });
  const counts = new Map<string, number>();
  for (const choice of choices) counts.set(choice.label, (counts.get(choice.label) ?? 0) + 1);
  return [{ value: '', label: 'Top level' }, ...choices.map(choice => counts.get(choice.label)! > 1 || choice.label === 'Top level' ? { ...choice, label: `${choice.label} · ${choice.value}` } : choice)];
}
export function organizationProblems(nodes: readonly OrganizationNode[], staff?: readonly StaffPerson[], source: readonly OrganizationNode[] = []) {
  if (nodes.length > 250) return 'Use at most 250 organization nodes.';
  const byId = new Map(nodes.map(node => [node.id, node])); if (byId.size !== nodes.length) return 'Every organization node needs a unique identity.';
  for (const node of nodes) {
    if (!setupUuid(node.id) || !['leadership', 'department', 'team', 'position'].includes(node.kind) || !['violet', 'blue', 'teal', 'rose', 'slate'].includes(node.tone) || !node.name.trim() || node.name.trim().length > 120 || node.description.trim().length > 1000) return 'Every node needs a name, supported type and colour, and bounded description.';
    if (new Set(node.member_ids).size !== node.member_ids.length || node.member_ids.length > 500 || !node.member_ids.every(setupUuid) || node.head_staff_id !== null && !setupUuid(node.head_staff_id)) return 'Review this node’s people links.';
    const seen = new Set([node.id]); let parent = node.parent_id;
    while (parent) { if (seen.has(parent)) return 'Reporting lines cannot form a cycle.'; const ancestor = byId.get(parent); if (!ancestor) return 'Every reporting parent must belong to this structure.'; seen.add(parent); if (seen.size > 12) return 'Use at most 12 levels of reporting.'; parent = ancestor.parent_id; }
    if (staff) for (const id of new Set([...node.member_ids, ...(node.head_staff_id ? [node.head_staff_id] : [])])) { const person = staff.find(person => person.id === id), old = source.find(item => item.id === node.id); if (!person) return 'Every linked person must have a staff record in this institution.'; if (person.status === 'inactive' && !old?.member_ids.includes(id) && old?.head_staff_id !== id) return 'Inactive staff cannot be newly linked to a node. Existing inactive links may be retained or removed.'; }
  }
  return '';
}
export function organizationRemove(nodes: readonly OrganizationNode[], id: string) { const parent = nodes.find(node => node.id === id)?.parent_id ?? null; return nodes.filter(node => node.id !== id).map(node => node.parent_id === id ? { ...node, parent_id: parent } : node); }
export function organizationOutline(nodes: readonly OrganizationNode[], search: string, department = '') { const text = search.trim().toLocaleLowerCase(), visible = new Set<string>(); for (const node of nodes) if ((!text || `${node.name} ${node.description}`.toLocaleLowerCase().includes(text)) && (!department || organizationDescendants(nodes, department).has(node.id))) { visible.add(node.id); let parent = node.parent_id; const seen = new Set<string>(); while (parent && !seen.has(parent)) { seen.add(parent); visible.add(parent); parent = nodes.find(item => item.id === parent)?.parent_id ?? null; } } const rows: Array<{ node: OrganizationNode; depth: number }> = []; const walk = (parent: string | null, depth: number) => { for (const node of nodes.filter(node => node.parent_id === parent)) { if (visible.has(node.id)) rows.push({ node, depth }); if (depth < 12) walk(node.id, depth + 1); } }; walk(null, 0); return rows; }
