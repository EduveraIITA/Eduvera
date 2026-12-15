import type { RoutineNotificationCategory } from '../../../packages/contracts/src/wire/features/notificationPreferences.js';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';

/** Reuse the accepted refresh event as the bell notification's source and access check. */
export async function recordOperationalNotification(
  tx: Transaction<Database>,
  eventId: string,
  recipients: string[],
  content: { title: string; body: string; link: string; routineCategory?: RoutineNotificationCategory },
) {
  if (!recipients.length) return;
  await sql`
    INSERT INTO notifications (recipient_id,kind,title,body,link,dedupe_key,created_at,routine_category)
    SELECT recipient.user_id,'general',${content.title},${content.body},${content.link},
      'event:' || event.id::text,event.created_at,${content.routineCategory ?? null}
    FROM event_outbox event
    CROSS JOIN LATERAL unnest(event.audience_user_ids) AS recipient(user_id)
    WHERE event.id=${eventId}::uuid AND recipient.user_id=ANY(${recipients}::uuid[])
      AND notification_event_is_currently_visible(event.id,recipient.user_id)
    ON CONFLICT DO NOTHING
  `.execute(tx);
}
