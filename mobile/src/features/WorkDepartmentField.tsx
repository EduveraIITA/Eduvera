import { useQueryClient } from '@tanstack/react-query';
import type { OrganizationDepartmentChoice, OrganizationWorkspace } from '../../../packages/contracts/src/wire/features/organization/api';
import { organizationAncestors } from '../lib/organization-path';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { ChoiceMenu, ControlButton } from '../ui/DomainControls';
import { Field } from '../ui/components';

export type WorkDepartment = OrganizationDepartmentChoice | string | null;
const organizationPath = (schoolId: string) => `/api/v1/schools/${encodeURIComponent(schoolId)}/organization/`;

export function workDepartmentInput(value: WorkDepartment) {
  if (value && typeof value !== 'string') return { department: value.expected_name, organization_department: value };
  return { department: value?.trim() ?? '' };
}

export function useRefreshWorkDepartments(schoolId: string) {
  const { scopeKey } = useSession(), client = useQueryClient();
  return () => { void client.invalidateQueries({ queryKey: ['campus', scopeKey, organizationPath(schoolId)], exact: true }); };
}

export function WorkDepartmentField({ schoolId, value, disabled, onChange }: {
  schoolId: string; value: WorkDepartment; disabled: boolean; onChange(value: WorkDepartment): void;
}) {
  const organization = useApi<OrganizationWorkspace>(organizationPath(schoolId));
  const nodes = organization.isError ? [] : organization.data?.nodes ?? [];
  const byId = new Map(nodes.map(node => [node.id, node]));
  const departments = nodes.flatMap(node => {
    if (node.kind !== 'department') return [];
    const ancestors = organizationAncestors(node, byId);
    return ancestors ? [{ node, ancestors }] : [];
  });
  const custom = typeof value === 'string';
  const stale = !!value && !custom && !departments.some(({ node, ancestors }) => node.id === value.id && node.name === value.expected_name &&
    (value.expected_ancestors === undefined || JSON.stringify(value.expected_ancestors) === JSON.stringify(ancestors)));
  return <>
    <ChoiceMenu showLabel label="Department (optional)" value={custom ? 'custom' : stale ? 'previous' : value?.id ?? ''}
      disabled={disabled} options={[
        { value: '', label: 'No department' },
        ...(stale ? [{ value: 'previous', label: [...(value.expected_ancestors ?? []).map(node => node.name), value.expected_name].join(' › ') + ' · Previous selection' }] : []),
        ...departments.map(({ node, ancestors }) => ({ value: node.id, label: [...ancestors.map(parent => parent.name), node.name].join(' › ') })),
        { value: 'custom', label: 'Enter a department name' },
      ]} onChange={next => {
        if (next === 'previous') return;
        const department = departments.find(({ node }) => node.id === next);
        onChange(department ? { id: department.node.id, expected_name: department.node.name,
          ...(organization.data?.supports_department_paths === true ? { expected_ancestors: department.ancestors } : {}),
        } : next === 'custom' ? '' : null);
      }} />
    {custom ? <Field label="Department name" placeholder="e.g. Computer Science" value={value} onChangeText={onChange} maxLength={120} editable={!disabled} /> : null}
    {organization.isError || stale ? <ControlButton title="Refresh organization departments" disabled={disabled || organization.isFetching}
      onPress={() => void organization.refetch()} /> : null}
  </>;
}
