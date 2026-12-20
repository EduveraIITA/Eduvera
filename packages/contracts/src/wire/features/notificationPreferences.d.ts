export type RoutineNotificationCategory = 'equipment_activity' | 'accommodation_activity' | 'fee_activity' | 'dining_activity' | 'repair_activity' | 'feedback_activity' | 'announcement_activity';

export interface NotificationPreferences {
  revision: number;
  muted_categories: RoutineNotificationCategory[];
}

export interface NotificationPreferencesView extends NotificationPreferences {
  editable: boolean;
}
