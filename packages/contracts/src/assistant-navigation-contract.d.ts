export type AssistantWorkspaceContext = { version: '1'; screen_key?: string };
export type AssistantNavigationDestination = { key: string; label: string; href: string };
export type AssistantNavigationResult = {
  version: '1';
  run_id: string;
  thread_id: string;
  client_id: string;
  mode: 'open' | 'choices';
  destinations: AssistantNavigationDestination[];
};
