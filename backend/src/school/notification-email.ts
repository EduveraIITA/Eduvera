import { pushAvailability } from "./notification-push.js";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import type { Database } from "../database/types.js";
import { config } from "../config.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { sendTransactionalEmail } from "../common/email-transport.js";

type Db = Kysely<Database> | Transaction<Database>;
const canSend = () => executionEnvironmentStorage.getStore()?.kind !== "simulation" && config().INVITATION_EMAIL_ENABLED;
const status = async (db: Db,userId:string) => {
  const account = await db.selectFrom("users").select("email_verified_at").where("id","=",userId).where("is_active","=",true).executeTakeFirst();
  if (!account) throw new ForbiddenException("Confirm your active account.");
  const pref=await db.selectFrom("notification_preferences").select(["revision","email_enabled_at"]).where("user_id","=",userId).executeTakeFirst();
  return {revision:pref?.revision??0,in_app:{enabled:true},email:{enabled:!!pref?.email_enabled_at,
    available:canSend()&&!!account.email_verified_at, verified:!!account.email_verified_at,provider_configured:canSend()},
    push:pushAvailability()};
};
export const notificationChannelStatus = status;

export async function changeNotificationEmail(db: Kysely<Database>,userId:string,raw:unknown) {
  const input=z.strictObject({expected_revision:z.number().int().nonnegative(),enabled:z.boolean()}).parse(raw);
  if (executionEnvironmentStorage.getStore()?.kind==="simulation") throw new ForbiddenException("External notification delivery is managed in Live.");
  return db.transaction().execute(async transaction=>{
    const account=await transaction.selectFrom("users").select("id").where("id","=",userId).where("is_active","=",true).forUpdate().executeTakeFirst();
    if (!account) throw new ForbiddenException("Confirm your active account.");
    const current=await status(transaction,userId);
    if(input.enabled===current.email.enabled)return current;
    if(input.expected_revision!==current.revision)throw new ConflictException("Your preferences changed. Refresh and try again.");
    if(input.enabled&&!current.email.available)throw new BadRequestException("Confirm your email and campus email delivery before enabling it.");
    const changed={revision:current.revision+1,email_enabled_at:input.enabled?executionNow():null,updated_at:executionNow()};
    await transaction.insertInto("notification_preferences").values({user_id:userId,muted_categories:[],...changed})
      .onConflict(conflict=>conflict.column("user_id").doUpdateSet(changed)).execute();
    return status(transaction,userId);
  });
}

/** Uses the existing bounded email worker. No message body, learner details,
 * or confidential campus name leaves the app in the email. */
export async function deliverPendingNotificationMail(db: Db,budget:number) {
  if (!canSend() || budget<1) return 0;
  await sql`UPDATE notifications SET email_delivery_state='unknown' WHERE email_delivery_state='sending'
    AND email_delivery_at<now()-interval '2 minutes'`.execute(db);
  // The visibility function traverses all owning authorization sources. Never
  // plan a visibility scan when no verified account has opted in.
  const enabled=await db.selectFrom('notification_preferences as p').innerJoin('users as u','u.id','p.user_id')
    .select('p.user_id').where('p.email_enabled_at','is not',null).where('u.is_active','=',true)
    .where('u.email_verified_at','is not',null).limit(1).executeTakeFirst();
  if(!enabled)return 0;
  let delivered=0;
  for(let index=0;index<budget;index++){
    const claimed=(await sql<{id:string;recipient_id:string}>`WITH eligible AS MATERIALIZED (
      SELECT n.id FROM notifications n JOIN notification_preferences p ON p.user_id=n.recipient_id
      JOIN users u ON u.id=n.recipient_id AND u.is_active AND u.email_verified_at IS NOT NULL
      WHERE p.email_enabled_at IS NOT NULL AND n.created_at>=p.email_enabled_at
        AND n.created_at>now()-interval '24 hours' AND n.read_at IS NULL AND n.email_delivery_state IS NULL
        AND (n.attention_eligible OR n.routine_category IS NULL OR NOT n.routine_category=ANY(p.muted_categories))
    ), candidate AS (
      SELECT n.id FROM eligible JOIN notifications n ON n.id=eligible.id
      WHERE n.email_delivery_state IS NULL AND n.read_at IS NULL
        AND notification_is_currently_visible(n.id,n.recipient_id)
      ORDER BY n.created_at,n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED
    ) UPDATE notifications n SET email_delivery_state='sending',email_delivery_at=now()
    FROM candidate WHERE n.id=candidate.id RETURNING n.id,n.recipient_id`.execute(db)).rows[0];
    if(!claimed)break;
    const current=(await sql<{email:string}>`SELECT u.email FROM notifications n JOIN users u ON u.id=n.recipient_id
      JOIN notification_preferences p ON p.user_id=u.id WHERE n.id=${claimed.id}::uuid AND u.is_active AND u.email_verified_at IS NOT NULL
      AND p.email_enabled_at IS NOT NULL AND n.created_at>=p.email_enabled_at AND n.read_at IS NULL
      AND (n.attention_eligible OR n.routine_category IS NULL OR NOT n.routine_category=ANY(p.muted_categories))
      AND notification_is_currently_visible(n.id,u.id)`.execute(db)).rows[0];
    let state="cancelled";
    if(current){
      try{
        const link=new URL("/more/notifications",config().PUBLIC_URL).href;
        await sendTransactionalEmail({senderName:"ThatCampus",to:current.email,subject:"New ThatCampus update",
          text:`You have a campus update. Sign in to view it: ${link}\nYou can change email delivery in Notification preferences.`,
          html:`<p>You have a campus update. Sign in to view it.</p><p><a href="${link}">Open ThatCampus</a></p><p>You can change email delivery in Notification preferences.</p>`,
          idempotencyKey:`notification/${claimed.id}`});
        state="accepted";
      }catch{state="unknown";}
    }
    await sql`UPDATE notifications SET email_delivery_state=${state},email_delivery_at=now() WHERE id=${claimed.id}::uuid AND email_delivery_state='sending'`.execute(db);
    delivered++;
  }
  return delivered;
}
