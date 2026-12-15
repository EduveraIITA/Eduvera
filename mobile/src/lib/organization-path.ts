import type { OrganizationNode } from '../../../packages/contracts/src/wire/features/organization/api';

type PathNode = Pick<OrganizationNode, 'id' | 'parent_id' | 'name'>;

export function organizationAncestors(node: PathNode, nodes: ReadonlyMap<string, PathNode>) {
  const ancestors: Array<{ id: string; name: string }> = [];
  const visited = new Set([node.id]);
  let parentId = node.parent_id;
  while (parentId) {
    const parent = nodes.get(parentId);
    if (!parent || visited.has(parentId) || ancestors.length >= 11) return null;
    ancestors.unshift({ id: parent.id, name: parent.name });
    visited.add(parent.id);
    parentId = parent.parent_id;
  }
  return ancestors;
}
