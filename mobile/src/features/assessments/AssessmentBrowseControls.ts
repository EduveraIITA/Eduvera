import { workspaceUiInput, workspaceUiPress } from '../../lib/workspace-ui-controls';

export function assessmentSearchControls({ owner, open, value, toggle, change }: {
  owner: 'assessment' | 'result'; open: boolean; value: string; toggle: () => void; change: (value: string) => void;
}) {
  const id = `${owner}-search`;
  return [
    workspaceUiPress({ id: `toggle-${id}`, label: open ? 'Close search' : 'Search',
      onPress: () => { toggle(); return true; }, verify: next => next.controls.some(control => control.id === id) !== open }),
    ...(open ? [workspaceUiInput({ id, label: owner === 'assessment' ? 'Find an assessment' : 'Find a result', kind: 'text', value,
      onChange: input => {
        if (input.length > 120 || /\p{Cc}/u.test(input)) return false;
        change(input);
        return true;
      } })] : []),
  ];
}

export function assessmentPageControls({ owner, page, pages, change, listId, summaryFor }: {
  owner: 'assessment' | 'result'; page: number; pages: number; change: (page: number) => void;
  listId: string; summaryFor: (page: number) => string;
}) {
  if (pages <= 1) return [];
  return ([['previous', -1], ['next', 1]] as const).map(([direction, delta]) => {
    const destination = page + delta;
    return workspaceUiPress({ id: `${direction}-${owner}-page`, label: direction === 'previous' ? 'Previous' : 'Next',
      enabled: destination >= 1 && destination <= pages,
      onPress: () => { change(destination); return true; },
      verify: next => next.controls.some(control => control.id === listId && control.value === summaryFor(destination)),
    });
  });
}
