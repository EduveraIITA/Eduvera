export type RoutineNotificationCategory = 'equipment_activity' | 'accommodation_activity';

export interface NotificationPreferences {
  revision: number;
  muted_categories: RoutineNotificationCategory[];
}

export interface NotificationPreferencesView extends NotificationPreferences {
  editable: boolean;
}
