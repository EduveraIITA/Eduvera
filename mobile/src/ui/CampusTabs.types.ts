export interface CampusTabsProps {
  hidden: boolean;
  sidebar: boolean;
  blocked: boolean;
  assistant: boolean;
  workCount: number;
  attentionTabs?: Readonly<Record<string, number>>;
  activeRoot: string;
  onTabPress(root: string): void;
  onAssistantPress(): void;
}
