export type WorkspaceUiOperation = 'open' | 'inspect' | 'act';
export type WorkspaceUiNavigation = 'managed' | 'manifest' | 'handoff';

/** A stable schema identity is independent of a mounted owner and an individual invocation. */
export type WorkspaceUiActionKind = 'observation' | 'navigation' | 'local_edit' | 'monitored_effect' | 'review_request' | 'handoff';
export type WorkspaceUiExposure = 'local_only' | 'selected_value' | 'safe_summary';
export type WorkspaceUiInputSchema = 'workspace-ui.no-input.v1' | 'workspace-ui.calendar-day.v1'
  | 'workspace-ui.bounded-text.v1' | 'workspace-ui.choice.v1' | 'workspace-ui.boolean.v1';

export interface WorkspaceUiScreenDefinition {
  readonly id: string;
  readonly revision: number;
  readonly variant: string;
  readonly coverage: 'registered' | 'navigation_only' | 'human_handoff';
  readonly observation: 'workspace-ui.observation.v1';
}

export interface WorkspaceUiActionDefinition {
  readonly effect: WorkspaceUiActionKind;
  readonly input: WorkspaceUiInputSchema;
  readonly exposure: WorkspaceUiExposure;
  readonly capability?: string;
}

export interface WorkspaceUiControl {
  readonly control_id: string;
  readonly label: string;
  readonly kind: 'button' | 'text' | 'date' | 'select' | 'checkbox' | 'row' | 'table' | 'dialog';
  readonly action: 'press' | 'set' | null;
  readonly definition?: WorkspaceUiActionDefinition;
  /** Numbered IDs are assigned within an observation, never backend resource IDs. */
  readonly numbered_max?: number;
}

export type WorkspaceUiOwnerSelector =
  | { readonly key: string; readonly format: 'uuid' | 'page' | 'period' | 'instant' }
  | { readonly key: string; readonly format: 'choice'; readonly choices: readonly string[] };

/** Additional selectors allowed on the mounted owner, never model-provided navigation arguments. */
export interface WorkspaceUiOwnerRoute {
  readonly version: 1;
  readonly selectors: readonly WorkspaceUiOwnerSelector[];
  readonly exclusive?: readonly (readonly [string, string])[];
}

export interface WorkspaceUiFeature {
  readonly feature_id: string;
  readonly definition?: WorkspaceUiScreenDefinition;
  readonly label: string;
  readonly description: string;
  readonly href: string;
  readonly owner_route?: WorkspaceUiOwnerRoute;
  readonly navigation: WorkspaceUiNavigation;
  readonly context: readonly (
    | { readonly key: string; readonly kind: 'date'; readonly required: boolean }
    | { readonly key: string; readonly kind: 'bound'; readonly required: true }
  )[];
  /** An empty list identifies a link the user can open from the workspace. */
  readonly actions: readonly WorkspaceUiOperation[];
  readonly controls: readonly WorkspaceUiControl[];
  /** The actual workspace contribution, including its scoped actions without record IDs. */
  readonly authorization: {
    readonly source: 'workspace_surface' | 'workspace_area' | 'workspace_menu' | 'current_account';
    readonly capability_keys: readonly string[];
    readonly scope_kinds: readonly string[];
  };
  /** The live owning API must still authorize a managed feature when it is used. */
  readonly owning_read: { readonly capability: string; readonly scope: 'assigned' | 'account' | 'operational' } | null;
}

export interface WorkspaceUiCatalog {
  readonly revision: string;
  readonly features: readonly WorkspaceUiFeature[];
}

export type WorkspaceUiFeatureDefinition = Omit<WorkspaceUiFeature, 'authorization'> & { readonly definition: WorkspaceUiScreenDefinition };
