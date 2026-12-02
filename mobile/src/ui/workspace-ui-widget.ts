import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import type { WorkspaceUiControl } from '../lib/workspace-ui-runtime';
import { browserCalendarDay, browserLocalDateTime } from '../lib/browser-temporal';

type Action = Parameters<NonNullable<WorkspaceUiControl['run']>>[1];
type MountedControl = () => WorkspaceUiControl | undefined;
type ControlIdentity = Pick<WorkspaceUiControl, 'id' | 'sourceKey' | 'verify'> & { visible?: boolean; enabled?: boolean };
type InteractiveControl = ControlIdentity & { effect: 'view' | 'draft' };

export type WorkspaceUiPressDescriptor = InteractiveControl & {
  onPress(action: Action): boolean;
  summary?: string;
};
export type WorkspaceUiInputDescriptor = InteractiveControl & {
  onChange(value: string, action: Action): boolean;
};
export type WorkspaceUiFieldDescriptor = WorkspaceUiInputDescriptor & { shareValue: true };
export type WorkspaceUiChoiceDescriptor = WorkspaceUiInputDescriptor & { shareOptions: true };
export type WorkspaceUiSummaryDescriptor = {
  id: string;
  kind: 'table' | 'dialog';
  summary?: string;
  visible?: boolean;
};

export function createWorkspaceUiWidgetRegistry() {
  const mounted = new Set<MountedControl>();
  return {
    register(read: MountedControl) {
      mounted.add(read);
      return () => { mounted.delete(read); };
    },
    read() {
      const controls: WorkspaceUiControl[] = [];
      for (const get of mounted) {
        const control = get();
        if (control) controls.push(control);
      }
      return controls;
    },
  };
}
export const WorkspaceUiWidgetContext = createContext<ReturnType<typeof createWorkspaceUiWidgetRegistry> | null>(null);

function useMountedControl(control: WorkspaceUiControl | undefined) {
  const owner = useContext(WorkspaceUiWidgetContext);
  const committed = useRef<WorkspaceUiControl | undefined>(undefined);
  const present = !!control;
  useLayoutEffect(() => { committed.current = control; });
  useLayoutEffect(() => present ? owner?.register(() => committed.current) : undefined, [owner, present]);
}

const eligible = (descriptor: InteractiveControl | undefined): descriptor is InteractiveControl =>
  descriptor?.visible !== false && (descriptor?.effect === 'view' || descriptor?.effect === 'draft');

export function useWorkspaceUiPress(descriptor: WorkspaceUiPressDescriptor | undefined, label: string, disabled: boolean, kind: 'button' | 'row' = 'button') {
  useMountedControl(eligible(descriptor) ? workspaceUiPress({
    ...descriptor, label, kind, enabled: descriptor.enabled !== false && !disabled,
  }) : undefined);
}

export function useWorkspaceUiField(
  descriptor: WorkspaceUiFieldDescriptor | undefined, label: string, value: string | undefined, disabled: boolean,
  { kind = 'text', maxLength, validate }: { kind?: 'text' | 'date'; maxLength?: number; validate?: (value: string) => boolean } = {},
) {
  useMountedControl(eligible(descriptor) && descriptor.shareValue === true && value !== undefined ? workspaceUiInput({
    ...descriptor, label, kind, value, enabled: descriptor.enabled !== false && !disabled,
    onChange(next, action) {
      if (maxLength !== undefined && next.length > maxLength || validate && !validate(next)) return false;
      return descriptor.onChange(next, action);
    },
  }) : undefined);
}

export function useWorkspaceUiChoice(
  descriptor: WorkspaceUiChoiceDescriptor | undefined, label: string, value: string, choices: readonly { label: string; value: string }[],
  disabled: boolean,
) {
  useMountedControl(eligible(descriptor) && descriptor.shareOptions === true && choices.length <= 24 ? workspaceUiInput({
    ...descriptor, label, kind: 'select', value,
    choices: choices.map(({ label, value }) => ({ label, value })), enabled: descriptor.enabled !== false && !disabled,
  }) : undefined);
}

export function useWorkspaceUiDate(
  descriptor: WorkspaceUiFieldDescriptor | undefined, label: string, value: string, disabled: boolean,
  minimumDate?: Date, maximumDate?: Date,
) {
  useWorkspaceUiField(descriptor, label, value, disabled, {
    kind: 'date',
    validate: next => browserCalendarDay(next) &&
      (!minimumDate || next >= browserLocalDateTime(minimumDate).slice(0, 10)) &&
      (!maximumDate || next <= browserLocalDateTime(maximumDate).slice(0, 10)),
  });
}

export function useWorkspaceUiSummary(descriptor: WorkspaceUiSummaryDescriptor | undefined, label: string) {
  useMountedControl(descriptor && descriptor.visible !== false ? workspaceUiSummary({ ...descriptor, label }) : undefined);
}
