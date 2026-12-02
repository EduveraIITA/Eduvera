import type { WorkspaceUiControl, WorkspaceUiEffectAction } from './workspace-ui-runtime';

type Action = Parameters<NonNullable<WorkspaceUiControl['run']>>[1];
type Metadata = Pick<WorkspaceUiControl, 'id' | 'label' | 'sourceKey' | 'verify' | 'acceptsDestination'> & { enabled?: boolean };

function visibleText(text: string, max: number) {
  return text.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, max);
}

function controlMetadata({ id, label, enabled = true, sourceKey, verify, acceptsDestination }: Metadata) {
  return { id, label: visibleText(label, 150), enabled, sourceKey, verify, acceptsDestination };
}

/** A pressable control forwards intent to the owning button or row handler. */
export function workspaceUiPress(config: Metadata & {
  kind?: 'button' | 'row';
  summary?: string;
  onPress(action: Action): boolean;
}): WorkspaceUiControl {
  const control = controlMetadata(config);
  return {
    ...control,
    kind: config.kind ?? 'button',
    ...(config.summary !== undefined ? { value: visibleText(config.summary, 300) } : {}),
    run: (value, action) => value === undefined && control.enabled && !action.signal.aborted && config.onPress(action),
  };
}

/** A visible monitored button requires a v2 admission and an owning verifier. */
export function workspaceUiEffectPress(config: Metadata & {
  verify: NonNullable<WorkspaceUiControl['verify']>;
  onPress(action: WorkspaceUiEffectAction): Promise<boolean>;
}): WorkspaceUiControl {
  const control = controlMetadata(config);
  return {
    ...control, kind: 'button',
    runEffect: async (value, action) => value === undefined && control.enabled && !action.signal.aborted && config.onPress(action),
  };
}

type Input =
  | { kind: 'text' | 'date'; value: string; onChange(value: string, action: Action): boolean }
  | { kind: 'select'; value: string; choices: NonNullable<WorkspaceUiControl['choices']>; onChange(value: string, action: Action): boolean }
  | { kind: 'checkbox'; value: boolean; onChange(value: boolean, action: Action): boolean };

/** The owner supplies the displayed value, bounds and ordinary change handler. */
export function workspaceUiInput(config: Metadata & Input): WorkspaceUiControl {
  const control = controlMetadata(config);
  // A rendered choice may also carry counts, icons, or private owner metadata.
  const choices = new Map<string, { value: string; label: string }>();
  if (config.kind === 'select') for (const { value, label } of config.choices) {
    if (choices.size === 24) break;
    if (value.length <= 120 && !/[\p{Cc}]/u.test(value) && !choices.has(value)) {
      choices.set(value, { value, label: visibleText(label, 150) });
    }
  }
  return {
    ...control,
    kind: config.kind,
    value: config.value,
    ...(config.kind === 'select' ? { choices: [...choices.values()] } : {}),
    run(value, action) {
      if (!control.enabled || action.signal.aborted) return false;
      return config.kind === 'checkbox'
        ? typeof value === 'boolean' && config.onChange(value, action)
        : typeof value === 'string' && config.onChange(value, action);
    },
  };
}

/** Describe a rendered table or dialog without providing a way to activate it. */
export function workspaceUiSummary({ id, label, kind, summary }: {
  id: string;
  label: string;
  kind: 'table' | 'dialog';
  summary?: string;
}): WorkspaceUiControl {
  return {
    id, kind, label: visibleText(label, 150), enabled: false,
    ...(summary !== undefined ? { value: visibleText(summary, 300) } : {}),
  };
}
