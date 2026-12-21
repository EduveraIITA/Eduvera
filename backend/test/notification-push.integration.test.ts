import type * as ConfigModule from "../src/config.js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import webPush from "web-push";
import { DatabaseService } from "../src/database/database.service.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { registerNotificationPush, revokeNotificationPush, deliverPendingNotificationPush } from "../src/school/notification-push.js";
vi.mock("../src/config.js",async load=>{
  const source=await load<typeof ConfigModule>();
  const keys={publicKey:"B"+"A".repeat(86),privateKey:"A".repeat(43)};
  return {...source,config:()=>({...source.config(),WEB_PUSH_PUBLIC_KEY:keys.publicKey,WEB_PUSH_PRIVATE_KEY:keys.privateKey,WEB_PUSH_SUBJECT:"mailto:notifications@example.test"})};
});
vi.mock("web-push",()=>({default:{sendNotification:vi.fn().mockResolvedValue({statusCode:201})}}));
const isolated=process.env.TEST_DATABASE_ISOLATED==="true";
if(isolated)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
let db:DatabaseService;
afterAll(async()=>{await db?.destroy();});
describe.skipIf(!isolated)("Account web push",()=>{
  it("registers a device, refuses unsafe endpoints, and sends only current generic notices once",async()=>{
    db=new DatabaseService();
    const fixture=await createClassPracticeFixture(db),user=fixture.owner;
    const endpoint="https://fcm.googleapis.com/fcm/send/"+randomUUID();
    const subscription={endpoint,keys:{p256dh:randomBytes(65).toString("base64url"),auth:randomBytes(16).toString("base64url")}};
    await expect(registerNotificationPush(db,user.id,{...subscription,endpoint:"https://127.0.0.1/private"})).rejects.toThrow();
    const rollback = new Error("rollback empty-subscription probe");
    await expect(db.transaction().execute(async tx=>{
      await tx.updateTable("notification_push_subscriptions").set({revoked_at:new Date()}).execute();
      const queries=vi.spyOn(tx,"executeQuery");
      expect(await deliverPendingNotificationPush(tx,1)).toBe(0);
      expect(queries.mock.calls.some(([query])=>typeof query==='object' && 'sql' in query && query.sql.includes('notification_is_currently_visible'))).toBe(false);
      queries.mockRestore();
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await registerNotificationPush(db,user.id,subscription)).toMatchObject({enabled:true});
    const muted=await db.insertInto("notifications").values({recipient_id:user.id,kind:"general",title:"Routine",body:"Routine",routine_category:"fee_activity",
      dedupe_key:"synthetic:"+randomUUID(),created_at:new Date(Date.now()+1000)}).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("notification_preferences").values({user_id:user.id,revision:1,muted_categories:["fee_activity"],updated_at:new Date()}).execute();
    const notice=await db.insertInto("notifications").values({recipient_id:user.id,kind:"general",title:"Private case",
      body:"Private facts",dedupe_key:"synthetic:"+randomUUID(),created_at:new Date(Date.now()+1000)}).returning("id").executeTakeFirstOrThrow();
    await revokeNotificationPush(db,fixture.teacher.id,{endpoint});
    await deliverPendingNotificationPush(db,10);
    const calls=vi.mocked(webPush.sendNotification).mock.calls.filter(call=>call[0].endpoint===endpoint);
    expect(calls).toHaveLength(1);expect(calls[0]?.[1]).toContain("new campus update");
    expect(calls[0]?.[1]).not.toContain("Private facts");
    await deliverPendingNotificationPush(db,10);
    expect(vi.mocked(webPush.sendNotification).mock.calls.filter(call=>call[0].endpoint===endpoint)).toHaveLength(1);
    const evidence=await db.executeQuery((await import("kysely")).sql`SELECT state FROM notification_push_deliveries WHERE notification_id=${notice.id}::uuid`.compile(db));
    expect(evidence.rows).toEqual([{state:"accepted"}]);
    expect(await db.executeQuery((await import("kysely")).sql`SELECT state FROM notification_push_deliveries WHERE notification_id=${muted.id}::uuid`.compile(db))).toMatchObject({rows:[]});
    expect(await revokeNotificationPush(db,user.id,{endpoint})).toMatchObject({enabled:false});
  });
});
