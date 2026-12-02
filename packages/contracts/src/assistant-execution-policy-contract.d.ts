export type AssistantBehaviorMode = 'chat' | 'interactive' | 'read_only';
export type AssistantPresentation = 'compact' | 'fullscreen' | 'split';

export type AssistantPolicyReference = {
  version: '1';
  context_id: string;
  revision: number;
  client_id: string;
  view_session: string;
  generation: number;
  grant_id?: string;
};

export type AssistantPolicyChange = {
  expected_revision: number;
  mode: AssistantBehaviorMode;
  client_id: string;
  view_session: string;
  generation: number;
  presentation: AssistantPresentation;
  request_id: string;
};

export type AssistantExecutionPolicy = {
  version: '1';
  context_id: string;
  revision: number;
  mode: AssistantBehaviorMode;
  route: 'api' | 'workspace';
  effect_ceiling: 'authorized' | 'observe';
  client_id: string;
  view_session: string | null;
  generation: number;
  grant: { id: string; expires_at: string } | null;
};
