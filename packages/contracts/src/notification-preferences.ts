import type { NotificationPreferencesView, RoutineNotificationCategory } from './wire/features/notificationPreferences';
export type { RoutineNotificationCategory } from './wire/features/notificationPreferences';

const categoryKeys: Record<RoutineNotificationCategory, true> = {
  equipment_activity: true,
  accommodation_activity: true,
  fee_activity: true,
  dining_activity: true,
  repair_activity: true,
  feedback_activity: true,
  announcement_activity: true,
};
export const routineNotificationCategories = Object.keys(categoryKeys) as readonly RoutineNotificationCategory[];

export function parseNotificationPreferences(value: unknown): NotificationPreferencesView {
  if (!value || typeof value !== 'object' || !('revision' in value) || !('muted_categories' in value) || !('editable' in value)) {
    throw new Error('Notification preferences could not be confirmed.');
  }
  const { revision, muted_categories, editable } = value;
  if (typeof editable !== 'boolean' || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0
    || !Array.isArray(muted_categories)
    || muted_categories.length > routineNotificationCategories.length
    || new Set(muted_categories).size !== muted_categories.length
    || !muted_categories.every(item => routineNotificationCategories.some(category => category === item))) {
    throw new Error('Notification preferences could not be confirmed.');
  }
  return { revision, editable, muted_categories: routineNotificationCategories.filter(category => muted_categories.includes(category)) };
}
