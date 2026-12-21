import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import webPush from "web-push";
import { assertLiveExternalEffect } from "../common/simulation-effects.js";
import type { Database } from "../database/types.js";
import { config } from "../config.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";

type Db = Kysely<Database> | Transaction<Database>;
export function pushSettings() {
  if(executionEnvironmentStorage.getStore()?.kind==="simulation")return null;
  const value=config();
  if(!value.WEB_PUSH_PUBLIC_KEY||!value.WEB_PUSH_PRIVATE_KEY||!value.WEB_PUSH_SUBJECT)return null;
  return {publicKey:value.WEB_PUSH_PUBLIC_KEY,privateKey:value.WEB_PUSH_PRIVATE_KEY,subject:value.WEB_PUSH_SUBJECT};
}
export function pushAvailability() {
  const settings=pushSettings();
  return {available:!!settings,...(settings?{public_key:settings.publicKey}:{})};
}
const endpoint = z.string().max(2048).url().refine(input=>{
  const url=new URL(input);
  return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.hash &&
    (["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].some(host=>url.hostname===host||url.hostname.endsWith("."+host))
      || url.hostname.endsWith(".notify.windows.com"));
},"This device push provider is unsupported.");
const subscriptionInput=z.strictObject({endpoint,keys:z.strictObject({
  p256dh:z.string().regex(/^[A-Za-z0-9_-]{87}$/),auth:z.string().regex(/^[A-Za-z0-9_-]{22}$/)
})});
export async function registerNotificationPush(db:Db,userId:string,raw:unknown) {
  if(!pushSettings())throw new BadRequestException("Device push delivery is unavailable.");
  const value=subscriptionInput.parse(raw);
  if(!await db.selectFrom("users").select("id").where("id","=",userId).where("is_active","=",true).executeTakeFirst())
    throw new ForbiddenException("Confirm your active account.");
  await sql`INSERT INTO notification_push_subscriptions(user_id,endpoint,p256dh,auth_secret,enabled_at)
    VALUES(${userId}::uuid,${value.endpoint},${value.keys.p256dh},${value.keys.auth},${executionNow()})
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,
      enabled_at=CASE WHEN notification_push_subscriptions.user_id=excluded.user_id AND notification_push_subscriptions.revoked_at IS NULL
        THEN notification_push_subscriptions.enabled_at ELSE excluded.enabled_at END,revoked_at=NULL`.execute(db);
  return {enabled:true};
}
export async function notificationPushStatus(db:Db,userId:string,raw:unknown) {
  if(!pushSettings())return {enabled:false};
  const value=z.strictObject({endpoint}).parse(raw);
  const row=(await sql<{enabled:boolean}>`SELECT EXISTS(SELECT 1 FROM notification_push_subscriptions
    WHERE user_id=${userId}::uuid AND endpoint=${value.endpoint} AND revoked_at IS NULL) AS enabled`.execute(db)).rows[0];
  return {enabled:row?.enabled===true};
}
export async function revokeNotificationPush(db:Db,userId:string,raw:unknown) {
  if(executionEnvironmentStorage.getStore()?.kind==="simulation")throw new ForbiddenException("Device push delivery is managed in Live.");
  const value=z.strictObject({endpoint}).parse(raw);
  await sql`UPDATE notification_push_subscriptions SET revoked_at=${executionNow()} WHERE user_id=${userId}::uuid AND endpoint=${value.endpoint}
    AND revoked_at IS NULL`.execute(db);
  return {enabled:false};
}

/** Current, source-authorized bell dispatch through the existing bounded worker.
 * Notification content is deliberately generic. A claim is never resent on uncertainty. */
export async function deliverPendingNotificationPush(db:Db,budget:number) {
  const settings=pushSettings();if(!settings||budget<1)return 0;
  await sql`UPDATE notification_push_deliveries SET state='unknown',updated_at=now()
    WHERE state='sending' AND updated_at<now()-interval '2 minutes'`.execute(db);
  const enabled=await db.selectFrom('notification_push_subscriptions as s').innerJoin('users as u','u.id','s.user_id')
    .select('s.id').where('s.revoked_at','is',null).where('u.is_active','=',true).limit(1).executeTakeFirst();
  if(!enabled)return 0;
  let count=0;
  for(let i=0;i<budget;i++){
    const row=(await sql<{subscription_id:string;notification_id:string}>`WITH eligible AS MATERIALIZED (
      SELECT subscription.id AS subscription_id,n.id AS notification_id
      FROM notification_push_subscriptions subscription JOIN notifications n ON n.recipient_id=subscription.user_id
      JOIN users account ON account.id=subscription.user_id AND account.is_active
      LEFT JOIN notification_preferences p ON p.user_id=subscription.user_id
      WHERE subscription.revoked_at IS NULL AND n.created_at>=subscription.enabled_at
        AND n.created_at>now()-interval '24 hours' AND n.read_at IS NULL
        AND (n.attention_eligible OR n.routine_category IS NULL OR p.user_id IS NULL OR NOT n.routine_category=ANY(p.muted_categories))
        AND NOT EXISTS(SELECT 1 FROM notification_push_deliveries existing WHERE existing.subscription_id=subscription.id AND existing.notification_id=n.id)
    ), candidate AS (
      SELECT eligible.subscription_id,eligible.notification_id
      FROM eligible JOIN notification_push_subscriptions subscription ON subscription.id=eligible.subscription_id
      JOIN notifications n ON n.id=eligible.notification_id AND n.recipient_id=subscription.user_id
      WHERE subscription.revoked_at IS NULL AND n.read_at IS NULL
        AND notification_is_currently_visible(n.id,subscription.user_id)
      ORDER BY n.created_at,n.id,subscription.id LIMIT 1 FOR UPDATE OF subscription SKIP LOCKED
    ) INSERT INTO notification_push_deliveries(subscription_id,notification_id,state)
      SELECT subscription_id,notification_id,'sending' FROM candidate ON CONFLICT DO NOTHING RETURNING subscription_id,notification_id`.execute(db)).rows[0];
    if(!row)break;
    const current=(await sql<{endpoint:string;p256dh:string;auth_secret:string}>`SELECT s.endpoint,s.p256dh,s.auth_secret FROM notification_push_subscriptions s
      JOIN notifications n ON n.id=${row.notification_id}::uuid AND n.recipient_id=s.user_id
      JOIN users account ON account.id=s.user_id AND account.is_active
      LEFT JOIN notification_preferences p ON p.user_id=s.user_id
      WHERE s.id=${row.subscription_id}::uuid AND s.revoked_at IS NULL AND n.created_at>=s.enabled_at
        AND n.read_at IS NULL AND (n.attention_eligible OR n.routine_category IS NULL OR p.user_id IS NULL OR NOT n.routine_category=ANY(p.muted_categories))
        AND notification_is_currently_visible(n.id,s.user_id)`.execute(db)).rows[0];
    let state="cancelled";
    if(current&&endpoint.safeParse(current.endpoint).success){
      try{
        assertLiveExternalEffect("Web Push notification delivery");
        await webPush.sendNotification({endpoint:current.endpoint,keys:{p256dh:current.p256dh,auth:current.auth_secret}},
          JSON.stringify({title:"ThatCampus",body:"You have a new campus update.",url:"/more/notifications"}),
          {vapidDetails:settings,TTL:3600,timeout:10000});
        state="accepted";
      }catch(cause){
        const code=(cause as {statusCode?:number})?.statusCode;
        state=code===404||code===410?"cancelled":"unknown";
        if(code===404||code===410)await sql`UPDATE notification_push_subscriptions SET revoked_at=now() WHERE id=${row.subscription_id}::uuid AND endpoint=${current.endpoint}`.execute(db);
      }
    }
    await sql`UPDATE notification_push_deliveries SET state=${state},updated_at=now()
      WHERE subscription_id=${row.subscription_id}::uuid AND notification_id=${row.notification_id}::uuid AND state='sending'`.execute(db);
    count++;
  }
  return count;
}
