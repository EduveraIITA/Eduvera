import { ConflictException, ForbiddenException } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { RoutineNotificationCategory, NotificationPreferences } from '../../../packages/contracts/src/wire/features/notificationPreferences.js';
import type { Database } from '../database/types.js';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';

type Db = Kysely<Database> | Transaction<Database>;
const categoriesByName: Record<RoutineNotificationCategory, true> = {
  equipment_activity: true,
  accommodation_activity: true,
  fee_activity: true,
  dining_activity: true,
  repair_activity: true,
  feedback_activity: true,
  announcement_activity: true,
};
const routineCategories = Object.keys(categoriesByName) as RoutineNotificationCategory[];
const preferenceChange = z.object({
  expected_revision: z.number().int().nonnegative().max(2147483646),
  muted_categories: z.array(z.enum(routineCategories)).max(routineCategories.length)
    .refine(values => new Set(values).size === values.length, 'Choose each notification category once.'),
}).strict();

export async function readBellPreferences(db: Db, userId: string): Promise<NotificationPreferences> {
  return await db.selectFrom('notification_preferences').select(['revision','muted_categories'])
    .where('user_id','=',userId).executeTakeFirst() ?? { revision: 0, muted_categories: [] };
}

export async function changeBellPreferences(db: Kysely<Database>, userId: string, body: unknown) {
  const input = preferenceChange.parse(body);
  const categories = routineCategories.filter(category => input.muted_categories.includes(category));
  return db.transaction().execute(async tx => {
    // Serializes first creation and subsequent edits, including two devices.
    const account = await tx.selectFrom('users').select('id').where('id','=',userId).where('is_active','=',true)
      .forUpdate().executeTakeFirst();
    if (!account) throw new ForbiddenException('Confirm your account before changing notifications.');
    const current = await readBellPreferences(tx,userId);
    if (categories.length === current.muted_categories.length && categories.every(category => current.muted_categories.includes(category))) return current;
    if (input.expected_revision !== current.revision) throw new ConflictException('Your preferences changed. Refresh before choosing again.');
    const changed = { revision: current.revision + 1, muted_categories: categories, updated_at: executionNow() };
    await tx.insertInto('notification_preferences').values({ user_id: userId, ...changed })
      .onConflict(conflict => conflict.column('user_id').doUpdateSet(changed)).execute();
    return { revision: changed.revision, muted_categories: categories };
  });
}

/** The bell and bulk read use the same display rule, after source authority. */
export const bellPreferenceAdmits = sql`(attention_eligible OR routine_category IS NULL OR NOT EXISTS (
  SELECT 1 FROM bell_preferences preference WHERE routine_category=ANY(preference.muted_categories)
))`;

export function bellPreferencesFor(userId: string) {
  return sql`bell_preferences AS MATERIALIZED (
    SELECT muted_categories FROM notification_preferences WHERE user_id=${userId}::uuid
  )`;
}
